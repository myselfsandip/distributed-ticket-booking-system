import { Env } from "../config/env.config.js";
import { AppError, ConflictException } from "./app-error.js";
import { ErrorCodeEnum } from "./error-code.enum.js";
import { HTTPSTATUS } from "../config/http.config.js";

export interface InventoryEventSummary {
  id: string;
  title: string;
  venue: string;
  city: string;
  startsAt: string;
  status: "ON_SALE" | "QUEUE_LIVE" | "UPCOMING" | "SOLD_OUT";
  waitingRoomEnabled: boolean;
}

export interface ReserveResponse {
  orderId: string;
  expiresAt: string;
  totalPaise: number;
  event: {
    id: string;
    title: string;
    venue: string;
    startsAt: string;
  };
  items: Array<{
    tierId: string;
    tierName: string;
    qty: number;
    unitPricePaise: number;
  }>;
}

const base = () => Env.INVENTORY_SERVICE_URL.replace(/\/$/, "");

export const fetchEventSummary = async (
  eventId: string,
  correlationId?: string
): Promise<InventoryEventSummary> => {
  try {
    const res = await fetch(`${base()}/api/v1/events/${encodeURIComponent(eventId)}`, {
      headers: correlationId ? { "x-correlation-id": correlationId } : {},
    });
    if (!res.ok) {
      throw new AppError(
        `Inventory event lookup failed (${res.status})`,
        res.status === 404 ? HTTPSTATUS.NOT_FOUND : HTTPSTATUS.SERVICE_UNAVAILABLE,
        res.status === 404 ? ErrorCodeEnum.RESOURCE_NOT_FOUND : ErrorCodeEnum.INVENTORY_UNAVAILABLE
      );
    }
    const json = (await res.json()) as { data: InventoryEventSummary };
    return json.data;
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(
      "Inventory service is unavailable",
      HTTPSTATUS.SERVICE_UNAVAILABLE,
      ErrorCodeEnum.INVENTORY_UNAVAILABLE
    );
  }
};

export const reserveStockInInventory = async (
  payload: {
    orderId: string;
    eventId: string;
    messageId: string;
    ttlMinutes: number;
    items: Array<{ tierId: string; qty: number }>;
  },
  correlationId?: string
): Promise<ReserveResponse> => {
  let res: Response;
  try {
    res = await fetch(`${base()}/internal/reservations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-internal-secret": Env.INTERNAL_GATEWAY_SECRET,
        ...(correlationId ? { "x-correlation-id": correlationId } : {}),
      },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new AppError(
      "Inventory service is unavailable",
      HTTPSTATUS.SERVICE_UNAVAILABLE,
      ErrorCodeEnum.INVENTORY_UNAVAILABLE
    );
  }

  const json = (await res.json().catch(() => ({}))) as {
    message?: string;
    data?: ReserveResponse;
  };

  if (res.status === 409) {
    throw new ConflictException(
      json.message ?? "Requested tickets are sold out",
      ErrorCodeEnum.STOCK_INSUFFICIENT
    );
  }

  if (!res.ok || !json.data) {
    throw new AppError(
      json.message ?? "Could not reserve stock",
      res.status >= 400 && res.status < 500
        ? (res.status as 400 | 404 | 409)
        : HTTPSTATUS.SERVICE_UNAVAILABLE,
      ErrorCodeEnum.STOCK_INSUFFICIENT
    );
  }

  return json.data;
};

export const commitStockInInventory = async (
  orderId: string,
  messageId: string,
  correlationId?: string
): Promise<void> => {
  const res = await fetch(
    `${base()}/internal/reservations/${encodeURIComponent(orderId)}/commit`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-internal-secret": Env.INTERNAL_GATEWAY_SECRET,
        ...(correlationId ? { "x-correlation-id": correlationId } : {}),
      },
      body: JSON.stringify({ messageId }),
    }
  );
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(json.message ?? `CommitStock failed (${res.status})`);
  }
};

export const releaseStockInInventory = async (
  orderId: string,
  messageId: string,
  reason: string,
  correlationId?: string
): Promise<void> => {
  await fetch(
    `${base()}/internal/reservations/${encodeURIComponent(orderId)}/release`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-internal-secret": Env.INTERNAL_GATEWAY_SECRET,
        ...(correlationId ? { "x-correlation-id": correlationId } : {}),
      },
      body: JSON.stringify({ messageId, reason }),
    }
  ).catch(() => {});
};
