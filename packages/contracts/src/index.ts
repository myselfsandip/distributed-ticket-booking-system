import { z } from "zod";

export const KAFKA_TOPICS = {
  INVENTORY_COMMANDS: "inventory.commands",
  INVENTORY_EVENTS: "inventory.events",
  PAYMENT_COMMANDS: "payment.commands",
  PAYMENT_EVENTS: "payment.events",
  TICKET_COMMANDS: "ticket.commands",
  TICKET_EVENTS: "ticket.events",
  ORDER_EVENTS: "order.events",
} as const;

export type KafkaTopic = (typeof KAFKA_TOPICS)[keyof typeof KAFKA_TOPICS];

export const ALL_KAFKA_TOPICS: KafkaTopic[] = Object.values(KAFKA_TOPICS);

export const dlqTopicFor = (topic: string): string => `${topic}.dlq`;

export const messageEnvelopeSchema = z.object({
  messageId: z.string().min(1),
  correlationId: z.string().min(1),
  causationId: z.string().optional(),
  type: z.string().min(1),
  version: z.number().int().positive().default(1),
  occurredAt: z.string(),
  payload: z.record(z.string(), z.unknown()),
});

export type MessageEnvelope<TPayload = Record<string, unknown>> = Omit<
  z.infer<typeof messageEnvelopeSchema>,
  "payload"
> & {
  payload: TPayload;
};

// Command & Event payload schemas
export const reserveStockPayloadSchema = z.object({
  orderId: z.string().min(1),
  eventId: z.string().min(1),
  items: z.array(
    z.object({
      tierId: z.string().min(1),
      qty: z.number().int().positive(),
    })
  ),
  ttlMinutes: z.number().int().positive().optional(),
});

export const commitStockPayloadSchema = z.object({
  orderId: z.string().min(1),
});

export const releaseStockPayloadSchema = z.object({
  orderId: z.string().min(1),
  reason: z.string().optional(),
});

export const createPaymentOrderPayloadSchema = z.object({
  orderId: z.string().min(1),
  amountPaise: z.number().int().nonnegative(),
  razorpayOrderId: z.string().optional(),
  currency: z.string().default("INR"),
});

export const refundPaymentPayloadSchema = z.object({
  orderId: z.string().min(1),
  amountPaise: z.number().int().nonnegative().optional(),
  razorpayPaymentId: z.string().nullable().optional(),
  reason: z.string().optional(),
});

export const issueTicketsPayloadSchema = z.object({
  orderId: z.string().min(1),
  eventId: z.string().min(1),
  eventTitle: z.string().min(1),
  eventVenue: z.string().min(1),
  eventCity: z.string().min(1),
  eventStartsAt: z.string().min(1),
  ownerUserId: z.string().min(1),
  ownerEmail: z.string().email(),
  items: z.array(
    z.object({
      tierId: z.string().min(1),
      tierName: z.string().min(1),
      qty: z.number().int().positive(),
    })
  ),
});

export const paymentCapturedPayloadSchema = z.object({
  orderId: z.string().min(1),
  paymentId: z.string().optional(),
  razorpayOrderId: z.string().optional(),
  razorpayPaymentId: z.string().nullable().optional(),
  eventId: z.string().optional(),
});

export const paymentFailedPayloadSchema = z.object({
  orderId: z.string().min(1),
  reason: z.string().optional(),
});

export const reservationExpiredPayloadSchema = z.object({
  reservationId: z.string().optional(),
  orderId: z.string().min(1),
  tierId: z.string().optional(),
  qty: z.number().int().optional(),
});

export const ticketsIssuedPayloadSchema = z.object({
  orderId: z.string().min(1),
  eventId: z.string().min(1),
  ticketIds: z.array(z.string()),
});

export const paymentRefundedPayloadSchema = z.object({
  orderId: z.string().min(1),
  refundId: z.string().optional(),
  razorpayRefundId: z.string().optional(),
  amountPaise: z.number().int().nonnegative().optional(),
  reason: z.string().optional(),
});

export const createEnvelope = <TPayload extends Record<string, unknown>>(params: {
  messageId: string;
  correlationId: string;
  causationId?: string;
  type: string;
  version?: number;
  occurredAt?: string;
  payload: TPayload;
}): MessageEnvelope<TPayload> => ({
  messageId: params.messageId,
  correlationId: params.correlationId,
  causationId: params.causationId,
  type: params.type,
  version: params.version ?? 1,
  occurredAt: params.occurredAt ?? new Date().toISOString(),
  payload: params.payload,
});
