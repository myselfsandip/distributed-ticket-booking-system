import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { Env } from "../config/env.config.js";
import { logger } from "../config/logger.js";
import { db } from "../db/index.js";
import { outbox, payments, refunds, webhookEvents } from "../db/schema.js";
import { BadRequestException, NotFoundException, UnauthorizedException } from "../utils/app-error.js";

const notifyOrdersService = async (
  orderId: string,
  messageId: string,
  eventType: "PaymentCaptured" | "PaymentFailed" | "PaymentRefunded",
  payload: Record<string, unknown> = {},
  correlationId?: string
): Promise<void> => {
  try {
    await fetch(
      `${Env.ORDERS_SERVICE_URL.replace(/\/$/, "")}/internal/orders/${encodeURIComponent(orderId)}/events`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-internal-secret": Env.INTERNAL_GATEWAY_SECRET,
          ...(correlationId ? { "x-correlation-id": correlationId } : {}),
        },
        body: JSON.stringify({ messageId, eventType, payload }),
      }
    );
  } catch (err) {
    logger.warn("Could not notify orders service directly (outbox retains event)", {
      orderId,
      eventType,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};

export const verifyRazorpayWebhookSignature = (rawBody: Buffer, signature: string): boolean => {
  const expected = crypto
    .createHmac("sha256", Env.RAZORPAY_WEBHOOK_SECRET)
    .update(rawBody)
    .digest("hex");

  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

export const createPaymentOrder = async (input: {
  orderId: string;
  amountPaise: number;
  razorpayOrderId?: string;
  currency?: string;
  correlationId?: string;
}) => {
  const [existing] = await db
    .select()
    .from(payments)
    .where(eq(payments.orderId, input.orderId))
    .limit(1);

  if (existing) {
    return existing;
  }

  let rzpOrderId = input.razorpayOrderId ?? `order_RzP${nanoid(10)}`;

  // If real Razorpay test-mode credentials are configured, create a real order
  if (!input.razorpayOrderId && Env.RAZORPAY_KEY_ID && Env.RAZORPAY_KEY_SECRET) {
    try {
      const auth = Buffer.from(`${Env.RAZORPAY_KEY_ID}:${Env.RAZORPAY_KEY_SECRET}`).toString("base64");
      const res = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: {
          Authorization: `Basic ${auth}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: input.amountPaise,
          currency: input.currency ?? "INR",
          receipt: input.orderId,
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as { id?: string };
        if (json.id) rzpOrderId = json.id;
      }
    } catch (err) {
      logger.warn("Razorpay API call failed, falling back to test order ID", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(payments)
      .values({
        orderId: input.orderId,
        razorpayOrderId: rzpOrderId,
        amountPaise: input.amountPaise,
        currency: input.currency ?? "INR",
        status: "CREATED",
      })
      .returning();

    await tx.insert(outbox).values({
      aggregateId: input.orderId,
      topic: "payment.events",
      eventType: "PaymentOrderCreated",
      correlationId: input.correlationId ?? input.orderId,
      payload: {
        paymentId: created.id,
        orderId: created.orderId,
        razorpayOrderId: created.razorpayOrderId,
        amountPaise: created.amountPaise,
      },
    });

    return created;
  });
};

export const handleRazorpayWebhook = async (params: {
  rawBody: Buffer;
  signature: string | undefined;
  eventId: string | undefined;
  correlationId?: string;
}) => {
  if (!params.signature) {
    throw new UnauthorizedException("Missing X-Razorpay-Signature header");
  }
  if (!verifyRazorpayWebhookSignature(params.rawBody, params.signature)) {
    throw new UnauthorizedException("Invalid X-Razorpay-Signature");
  }
  if (!params.eventId) {
    throw new BadRequestException("Missing x-razorpay-event-id header");
  }

  let body: {
    event?: string;
    payload?: {
      payment?: {
        entity?: {
          id?: string;
          order_id?: string;
          amount?: number;
          error_description?: string;
        };
      };
    };
  };

  try {
    body = JSON.parse(params.rawBody.toString("utf8"));
  } catch {
    throw new BadRequestException("Invalid JSON webhook payload");
  }

  const eventType = body.event ?? "unknown";
  const paymentEntity = body.payload?.payment?.entity;
  const rzpOrderId = paymentEntity?.order_id;
  const rzpPaymentId = paymentEntity?.id;

  // Deduplicate webhook strictly via UNIQUE primary key on webhook_events.event_id
  const outcome = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(webhookEvents)
      .values({ eventId: params.eventId!, type: eventType })
      .onConflictDoNothing()
      .returning({ eventId: webhookEvents.eventId });

    if (inserted.length === 0) {
      return { duplicate: true, orderId: null as string | null, mappedEvent: null as null | "PaymentCaptured" | "PaymentFailed" };
    }

    if (!rzpOrderId) {
      return { duplicate: false, orderId: null, mappedEvent: null };
    }

    const [payment] = await tx
      .select()
      .from(payments)
      .where(eq(payments.razorpayOrderId, rzpOrderId))
      .limit(1);

    if (!payment) {
      logger.warn("Webhook received for unknown razorpayOrderId", { rzpOrderId, eventId: params.eventId });
      return { duplicate: false, orderId: null, mappedEvent: null };
    }

    // Order-tolerant state transitions (payment.captured may arrive without payment.authorized)
    let mappedEvent: "PaymentCaptured" | "PaymentFailed" | null = null;
    if (eventType === "payment.authorized" && payment.status === "CREATED") {
      await tx
        .update(payments)
        .set({ status: "AUTHORIZED", razorpayPaymentId: rzpPaymentId ?? payment.razorpayPaymentId, updatedAt: new Date() })
        .where(eq(payments.id, payment.id));
    } else if (eventType === "payment.captured" && payment.status !== "CAPTURED" && payment.status !== "REFUNDED") {
      await tx
        .update(payments)
        .set({ status: "CAPTURED", razorpayPaymentId: rzpPaymentId ?? payment.razorpayPaymentId, updatedAt: new Date() })
        .where(eq(payments.id, payment.id));
      mappedEvent = "PaymentCaptured";
    } else if (eventType === "payment.failed" && payment.status !== "CAPTURED" && payment.status !== "REFUNDED") {
      await tx
        .update(payments)
        .set({ status: "FAILED", razorpayPaymentId: rzpPaymentId ?? payment.razorpayPaymentId, updatedAt: new Date() })
        .where(eq(payments.id, payment.id));
      mappedEvent = "PaymentFailed";
    }

    if (mappedEvent) {
      await tx.insert(outbox).values({
        aggregateId: payment.orderId,
        topic: "payment.events",
        eventType: mappedEvent,
        correlationId: params.correlationId ?? payment.orderId,
        payload: {
          orderId: payment.orderId,
          paymentId: payment.id,
          razorpayOrderId: rzpOrderId,
          razorpayPaymentId: rzpPaymentId,
          eventId: params.eventId,
        },
      });
    }

    return { duplicate: false, orderId: payment.orderId, mappedEvent };
  });

  if (!Env.KAFKA_ENABLED && !outcome.duplicate && outcome.orderId && outcome.mappedEvent) {
    await notifyOrdersService(
      outcome.orderId,
      `wh_${params.eventId}`,
      outcome.mappedEvent,
      {
        razorpayPaymentId: rzpPaymentId,
        reason: paymentEntity?.error_description,
      },
      params.correlationId
    );
  }

  return outcome;
};

export const refundPayment = async (input: {
  orderId: string;
  reason?: string;
  amountPaise?: number;
  correlationId?: string;
}) => {
  const [payment] = await db
    .select()
    .from(payments)
    .where(eq(payments.orderId, input.orderId))
    .limit(1);

  if (!payment) {
    throw new NotFoundException(`Payment for order '${input.orderId}' not found`);
  }

  const amountPaise = input.amountPaise ?? payment.amountPaise;
  const rzpRefundId = `rfnd_RzP${nanoid(10)}`;

  const refund = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(refunds)
      .values({
        paymentId: payment.id,
        razorpayRefundId: rzpRefundId,
        status: "PROCESSED",
        amountPaise,
        reason: input.reason ?? "saga_compensation",
      })
      .returning();

    await tx
      .update(payments)
      .set({ status: "REFUNDED", updatedAt: new Date() })
      .where(eq(payments.id, payment.id));

    await tx.insert(outbox).values({
      aggregateId: payment.orderId,
      topic: "payment.events",
      eventType: "PaymentRefunded",
      correlationId: input.correlationId ?? payment.orderId,
      payload: {
        orderId: payment.orderId,
        refundId: created.id,
        razorpayRefundId: rzpRefundId,
        amountPaise,
      },
    });

    return created;
  });

  if (!Env.KAFKA_ENABLED) {
    await notifyOrdersService(
      payment.orderId,
      `rfd_${refund.id}`,
      "PaymentRefunded",
      { reason: input.reason ?? "saga_compensation" },
      input.correlationId
    );
  }

  return refund;
};

export const getPaymentByOrderId = async (orderId: string) => {
  const [payment] = await db
    .select()
    .from(payments)
    .where(eq(payments.orderId, orderId))
    .limit(1);
  return payment ?? null;
};
