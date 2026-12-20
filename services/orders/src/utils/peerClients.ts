import { Env } from "../config/env.config.js";
import { logger } from "../config/logger.js";

const headers = (correlationId?: string) => ({
  "Content-Type": "application/json",
  "x-internal-secret": Env.INTERNAL_GATEWAY_SECRET,
  ...(correlationId ? { "x-correlation-id": correlationId } : {}),
});

export const createPaymentOrderRemote = async (
  input: { orderId: string; amountPaise: number; razorpayOrderId: string },
  correlationId?: string
): Promise<void> => {
  try {
    await fetch(`${Env.PAYMENTS_SERVICE_URL.replace(/\/$/, "")}/internal/payments`, {
      method: "POST",
      headers: headers(correlationId),
      body: JSON.stringify(input),
    });
  } catch (err) {
    logger.warn("Could not reach payments service for CreatePaymentOrder (outbox retains command)", {
      orderId: input.orderId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};

export const requestRefundRemote = async (
  input: { orderId: string; reason: string; amountPaise: number },
  correlationId?: string
): Promise<void> => {
  try {
    await fetch(`${Env.PAYMENTS_SERVICE_URL.replace(/\/$/, "")}/internal/refunds`, {
      method: "POST",
      headers: headers(correlationId),
      body: JSON.stringify(input),
    });
  } catch (err) {
    logger.warn("Could not reach payments service for RefundPayment (outbox retains command)", {
      orderId: input.orderId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};

export const issueTicketsRemote = async (
  input: {
    messageId: string;
    orderId: string;
    eventId: string;
    eventTitle: string;
    eventVenue: string;
    eventCity: string;
    eventStartsAt: string;
    ownerUserId: string;
    ownerEmail: string;
    items: Array<{ tierId: string; tierName: string; qty: number }>;
  },
  correlationId?: string
): Promise<void> => {
  try {
    await fetch(`${Env.TICKETS_SERVICE_URL.replace(/\/$/, "")}/internal/tickets/issue`, {
      method: "POST",
      headers: headers(correlationId),
      body: JSON.stringify(input),
    });
  } catch (err) {
    logger.warn("Could not reach tickets service for IssueTickets (outbox retains command)", {
      orderId: input.orderId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
