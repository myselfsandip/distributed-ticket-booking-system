import crypto from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { Env } from "../config/env.config.js";
import { HTTPSTATUS } from "../config/http.config.js";
import { db } from "../db/index.js";
import {
  idempotencyKeys,
  inbox,
  orderItems,
  orders,
  outbox,
  type OrderItemRow,
  type OrderRow,
  type SagaStep,
  type SagaTimelineEntry,
} from "../db/schema.js";
import {
  ForbiddenException,
  NotFoundException,
  UnprocessableException,
} from "../utils/app-error.js";
import { ErrorCodeEnum } from "../utils/error-code.enum.js";
import {
  commitStockInInventory,
  fetchEventSummary,
  releaseStockInInventory,
  reserveStockInInventory,
} from "../utils/inventoryClient.js";
import {
  createPaymentOrderRemote,
  issueTicketsRemote,
  requestRefundRemote,
} from "../utils/peerClients.js";
import { verifyQueueToken } from "../utils/waitingRoom.js";
import type { CreateOrderInput, SagaEventInput } from "../validators/orders.validator.js";

export interface SerializedOrder
  extends Omit<OrderRow, "eventStartsAt" | "reservationExpiresAt" | "createdAt" | "updatedAt"> {
  eventStartsAt: string;
  reservationExpiresAt: string;
  createdAt: string;
  updatedAt: string;
  items: OrderItemRow[];
}

const serializeOrder = (order: OrderRow, items: OrderItemRow[]): SerializedOrder => ({
  ...order,
  eventStartsAt: order.eventStartsAt.toISOString(),
  reservationExpiresAt: order.reservationExpiresAt.toISOString(),
  createdAt: order.createdAt.toISOString(),
  updatedAt: order.updatedAt.toISOString(),
  items,
});

const hashRequest = (input: unknown): string => {
  return crypto.createHash("sha256").update(JSON.stringify(input)).digest("hex");
};

const timelineEntry = (
  step: SagaStep,
  label: string,
  detail: string
): SagaTimelineEntry => ({
  step,
  label,
  detail,
  timestamp: new Date().toISOString(),
});

export const createOrder = async (params: {
  userId: string;
  userEmail: string;
  idempotencyKey: string;
  queueToken?: string;
  input: CreateOrderInput;
  correlationId?: string;
}): Promise<{ statusCode: number; body: Record<string, unknown>; replayed: boolean }> => {
  const { userId, userEmail, idempotencyKey, queueToken, input, correlationId } = params;
  const requestHash = hashRequest(input);

  // 1. Check idempotency key first (key + user_id)
  const [existingIdem] = await db
    .select()
    .from(idempotencyKeys)
    .where(and(eq(idempotencyKeys.key, idempotencyKey), eq(idempotencyKeys.userId, userId)))
    .limit(1);

  if (existingIdem) {
    if (existingIdem.requestHash !== requestHash) {
      throw new UnprocessableException(
        "Idempotency-Key was already used with a different request payload",
        ErrorCodeEnum.IDEMPOTENCY_HASH_MISMATCH
      );
    }
    return {
      statusCode: existingIdem.statusCode,
      body: existingIdem.responseBody,
      replayed: true,
    };
  }

  // 2. Fetch event metadata and enforce waiting-room queue token during QUEUE_LIVE
  const event = await fetchEventSummary(input.eventId, correlationId);
  if (event.waitingRoomEnabled && event.status === "QUEUE_LIVE") {
    if (!queueToken) {
      throw new ForbiddenException(
        "Waiting room queue token is required during on-sale",
        ErrorCodeEnum.QUEUE_TOKEN_REQUIRED
      );
    }
    if (!verifyQueueToken(queueToken, event.id, userId)) {
      throw new ForbiddenException(
        "Invalid or expired waiting room queue token",
        ErrorCodeEnum.QUEUE_TOKEN_INVALID
      );
    }
  }

  const orderId = `ord_${nanoid(12).toUpperCase()}`;
  const expiresAt = new Date(Date.now() + Env.RESERVATION_TTL_MINUTES * 60 * 1000);
  const initialTimeline: SagaTimelineEntry[] = [
    timelineEntry("CREATED", "Order created", "Idempotency key verified & persisted"),
    timelineEntry("RESERVING", "ReserveStock command", "Sending reservation to inventory service"),
  ];

  // 3. Persist order in RESERVING + transactional outbox command
  await db.transaction(async (tx) => {
    await tx.insert(orders).values({
      id: orderId,
      userId,
      userEmail,
      eventId: event.id,
      eventTitle: event.title,
      eventVenue: `${event.venue} · ${event.city}`,
      eventStartsAt: new Date(event.startsAt),
      status: "PENDING",
      sagaStep: "RESERVING",
      totalPaise: 0,
      idempotencyKey,
      queueToken: queueToken ?? null,
      reservationExpiresAt: expiresAt,
      timeline: initialTimeline,
    });

    await tx.insert(outbox).values({
      aggregateId: orderId,
      topic: "order.events",
      eventType: "OrderCreated",
      correlationId: correlationId ?? orderId,
      payload: {
        orderId,
        eventId: event.id,
        userId,
        items: input.items,
      },
    });
  });

  // 4. Reserve stock in Inventory service (two-layer Redis Lua + Postgres truth)
  try {
    const reservation = await reserveStockInInventory(
      {
        orderId,
        eventId: event.id,
        messageId: `cmd_rsv_${orderId}`,
        ttlMinutes: Env.RESERVATION_TTL_MINUTES,
        items: input.items,
      },
      correlationId
    );

    const razorpayOrderId = `order_RzP${nanoid(10)}`;
    const nextTimeline: SagaTimelineEntry[] = [
      ...initialTimeline,
      timelineEntry(
        "RESERVED",
        "StockReserved event",
        `Inventory held until ${new Date(reservation.expiresAt).toISOString()}`
      ),
      timelineEntry(
        "PAYMENT_PENDING",
        "CreatePaymentOrder command",
        `Awaiting payment (${razorpayOrderId})`
      ),
    ];

    const serialized = await db.transaction(async (tx) => {
      const [updatedOrder] = await tx
        .update(orders)
        .set({
          sagaStep: "PAYMENT_PENDING",
          totalPaise: reservation.totalPaise,
          reservationExpiresAt: new Date(reservation.expiresAt),
          razorpayOrderId,
          timeline: nextTimeline,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, orderId))
        .returning();

      const insertedItems = await tx
        .insert(orderItems)
        .values(
          reservation.items.map((item) => ({
            orderId,
            tierId: item.tierId,
            tierName: item.tierName,
            qty: item.qty,
            unitPricePaise: item.unitPricePaise,
          }))
        )
        .returning();

      await tx.insert(outbox).values({
        aggregateId: orderId,
        topic: "payment.commands",
        eventType: "CreatePaymentOrder",
        correlationId: correlationId ?? orderId,
        payload: {
          orderId,
          amountPaise: reservation.totalPaise,
          razorpayOrderId,
        },
      });

      const data = serializeOrder(updatedOrder, insertedItems);
      const responseBody: Record<string, unknown> = {
        message: "Inventory reserved for 10 minutes",
        data,
      };

      await tx.insert(idempotencyKeys).values({
        key: idempotencyKey,
        userId,
        requestHash,
        responseBody,
        statusCode: HTTPSTATUS.CREATED,
      });

      return responseBody;
    });

    // When Kafka is disabled, fall back to direct HTTP command.
    // When Kafka is enabled, outbox relay publishes CreatePaymentOrder to payment.commands.
    if (!Env.KAFKA_ENABLED) {
      const createdData = serialized.data as SerializedOrder;
      void createPaymentOrderRemote(
        {
          orderId,
          amountPaise: reservation.totalPaise,
          razorpayOrderId: createdData.razorpayOrderId ?? "",
        },
        correlationId
      );
    }

    return {
      statusCode: HTTPSTATUS.CREATED,
      body: serialized,
      replayed: false,
    };
  } catch (err) {
    // Stock rejection or inventory outage → mark saga FAILED cleanly
    const reason = err instanceof Error ? err.message : "Reservation failed";
    const failTimeline = [
      ...initialTimeline,
      timelineEntry("FAILED", "StockRejected", reason),
    ];

    await db.transaction(async (tx) => {
      await tx
        .update(orders)
        .set({
          status: "FAILED",
          sagaStep: "FAILED",
          timeline: failTimeline,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, orderId));

      await tx.insert(outbox).values({
        aggregateId: orderId,
        topic: "order.events",
        eventType: "OrderFailed",
        correlationId: correlationId ?? orderId,
        payload: { orderId, reason },
      });
    });

    throw err;
  }
};

export const handleSagaEvent = async (
  orderId: string,
  input: SagaEventInput,
  correlationId?: string
): Promise<{ duplicate: boolean; order: SerializedOrder }> => {
  // Check inbox idempotency before mutating saga state
  const [alreadyProcessed] = await db
    .select({ messageId: inbox.messageId })
    .from(inbox)
    .where(eq(inbox.messageId, input.messageId))
    .limit(1);

  if (alreadyProcessed) {
    const existing = await getOrderById(orderId);
    return { duplicate: true, order: existing };
  }

  const [current] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!current) {
    throw new NotFoundException(`Order '${orderId}' not found`);
  }

  let nextStatus = current.status;
  let nextStep = current.sagaStep;
  let razorpayPaymentId = current.razorpayPaymentId;
  const appended: SagaTimelineEntry[] = [];
  const outboxEvents: Array<{ topic: string; eventType: string; payload: Record<string, unknown> }> = [];

  if (input.eventType === "PaymentCaptured") {
    razorpayPaymentId = input.payload.razorpayPaymentId ?? razorpayPaymentId;

    // Edge case from plan 6.3: Payment captured AFTER reservation expired → auto refund!
    if (current.status === "EXPIRED") {
      appended.push(
        timelineEntry("PAID", "Late PaymentCaptured webhook", "Payment arrived after hold expired"),
        timelineEntry(
          "REFUNDING",
          "Compensation: RefundPayment",
          "Reservation already expired — triggering automatic refund"
        ),
        timelineEntry("REFUNDED", "Order refunded", "Zero oversell invariant preserved")
      );
      nextStatus = "REFUNDED";
      nextStep = "REFUNDED";
      outboxEvents.push({
        topic: "payment.commands",
        eventType: "RefundPayment",
        payload: {
          orderId,
          razorpayPaymentId,
          amountPaise: current.totalPaise,
          reason: "late_webhook_after_expiry",
        },
      });
      if (!Env.KAFKA_ENABLED) {
        void requestRefundRemote(
          { orderId, reason: "late_webhook_after_expiry", amountPaise: current.totalPaise },
          correlationId
        );
      }
    } else if (current.status === "PENDING") {
      appended.push(
        timelineEntry("PAID", "PaymentCaptured webhook", `Payment verified (${razorpayPaymentId ?? "test"})`),
        timelineEntry("COMMITTING", "CommitStock command", "Moving held inventory to sold")
      );

      const items = await db
        .select()
        .from(orderItems)
        .where(eq(orderItems.orderId, orderId));

      const [venuePart, cityPart] = current.eventVenue.split(" · ");

      outboxEvents.push({
        topic: "inventory.commands",
        eventType: "CommitStock",
        payload: { orderId },
      });

      if (!Env.KAFKA_ENABLED) {
        await commitStockInInventory(orderId, `cmd_cmt_${orderId}`, correlationId);
        void issueTicketsRemote(
          {
            messageId: `cmd_tkt_${orderId}`,
            orderId,
            eventId: current.eventId,
            eventTitle: current.eventTitle,
            eventVenue: venuePart ?? current.eventVenue,
            eventCity: cityPart ?? "India",
            eventStartsAt: current.eventStartsAt.toISOString(),
            ownerUserId: current.userId,
            ownerEmail: current.userEmail,
            items: items.map((i) => ({ tierId: i.tierId, tierName: i.tierName, qty: i.qty })),
          },
          correlationId
        );
      }

      if (input.payload.autoConfirm) {
        nextStatus = "CONFIRMED";
        nextStep = "CONFIRMED";
        appended.push(
          timelineEntry("ISSUING_TICKETS", "IssueTickets command", "Emitted to ticket service"),
          timelineEntry("CONFIRMED", "Order confirmed", "Order settled and confirmed")
        );
      } else {
        nextStep = "ISSUING_TICKETS";
        appended.push(
          timelineEntry("ISSUING_TICKETS", "IssueTickets command", "Awaiting signed QR issuance")
        );
      }
      outboxEvents.push({
        topic: "ticket.commands",
        eventType: "IssueTickets",
        payload: {
          orderId,
          eventId: current.eventId,
          eventTitle: current.eventTitle,
          eventVenue: venuePart ?? current.eventVenue,
          eventCity: cityPart ?? "India",
          eventStartsAt: current.eventStartsAt.toISOString(),
          ownerUserId: current.userId,
          ownerEmail: current.userEmail,
          items: items.map((i) => ({ tierId: i.tierId, tierName: i.tierName, qty: i.qty })),
        },
      });
    }
  } else if (input.eventType === "PaymentFailed" || input.eventType === "ReservationExpired") {
    if (current.status === "PENDING") {
      const reason = input.payload.reason ?? input.eventType;
      if (!Env.KAFKA_ENABLED) {
        await releaseStockInInventory(orderId, `cmd_rel_${orderId}`, reason, correlationId);
      }
      nextStatus = "EXPIRED";
      nextStep = "EXPIRED";
      appended.push(
        timelineEntry(
          "RELEASING",
          input.eventType === "PaymentFailed" ? "Payment failed — releasing stock" : "Reservation expired",
          "ReleaseStock command sent to inventory service"
        ),
        timelineEntry("EXPIRED", "Stock released", "Inventory returned to Postgres + Redis")
      );
      if (input.eventType === "PaymentFailed") {
        outboxEvents.push({
          topic: "inventory.commands",
          eventType: "ReleaseStock",
          payload: { orderId, reason },
        });
      }
    }
  } else if (input.eventType === "TicketsIssued") {
    if (current.status === "PENDING") {
      nextStatus = "CONFIRMED";
      nextStep = "CONFIRMED";
      appended.push(
        timelineEntry("CONFIRMED", "TicketsIssued event", "Signed Ed25519 QR tickets added to wallet")
      );
      outboxEvents.push({
        topic: "order.events",
        eventType: "OrderConfirmed",
        payload: { orderId, userId: current.userId, eventId: current.eventId },
      });
    }
  } else if (input.eventType === "TicketIssueFailed") {
    await releaseStockInInventory(orderId, `cmd_rel_${orderId}`, "ticket_issue_failed", correlationId);
    nextStatus = "REFUNDED";
    nextStep = "REFUNDED";
    appended.push(
      timelineEntry("REFUNDING", "Compensation: TicketIssueFailed", "Triggering refund & stock release"),
      timelineEntry("REFUNDED", "Order refunded", "Buyer refunded automatically")
    );
    outboxEvents.push({
      topic: "payment.commands",
      eventType: "RefundPayment",
      payload: { orderId, razorpayPaymentId, amountPaise: current.totalPaise },
    });
  } else if (input.eventType === "PaymentRefunded") {
    nextStatus = "REFUNDED";
    nextStep = "REFUNDED";
    appended.push(timelineEntry("REFUNDED", "PaymentRefunded event", "Refund settled by provider"));
  }

  const nextTimeline = [...(current.timeline ?? []), ...appended];

  await db.transaction(async (tx) => {
    await tx
      .insert(inbox)
      .values({ messageId: input.messageId, eventType: input.eventType })
      .onConflictDoNothing();

    await tx
      .update(orders)
      .set({
        status: nextStatus,
        sagaStep: nextStep,
        razorpayPaymentId,
        timeline: nextTimeline,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, orderId));

    for (const evt of outboxEvents) {
      await tx.insert(outbox).values({
        aggregateId: orderId,
        topic: evt.topic,
        eventType: evt.eventType,
        correlationId: correlationId ?? orderId,
        payload: evt.payload,
      });
    }
  });

  const updated = await getOrderById(orderId);
  return { duplicate: false, order: updated };
};

const attachItems = async (rows: OrderRow[]): Promise<SerializedOrder[]> => {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const items = await db
    .select()
    .from(orderItems)
    .where(inArray(orderItems.orderId, ids));

  const map = new Map<string, OrderItemRow[]>();
  for (const item of items) {
    const list = map.get(item.orderId) ?? [];
    list.push(item);
    map.set(item.orderId, list);
  }
  return rows.map((r) => serializeOrder(r, map.get(r.id) ?? []));
};

export const listUserOrders = async (userId: string): Promise<SerializedOrder[]> => {
  const rows = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.createdAt));
  return attachItems(rows);
};

export const getOrderById = async (
  orderId: string,
  requester?: { id: string; role: string }
): Promise<SerializedOrder> => {
  const [row] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!row) {
    throw new NotFoundException(`Order '${orderId}' not found`);
  }
  if (
    requester &&
    requester.role !== "admin" &&
    requester.role !== "organizer" &&
    row.userId !== requester.id
  ) {
    throw new ForbiddenException("You cannot view another user's order");
  }
  const [serialized] = await attachItems([row]);
  return serialized;
};

export const listAdminSagas = async (limit = 50): Promise<SerializedOrder[]> => {
  const rows = await db
    .select()
    .from(orders)
    .orderBy(desc(orders.updatedAt))
    .limit(Math.min(200, Math.max(1, limit)));
  return attachItems(rows);
};
