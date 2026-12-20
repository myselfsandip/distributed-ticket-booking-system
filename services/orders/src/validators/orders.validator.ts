import { z } from "zod";

export const createOrderSchema = z.object({
  eventId: z.string().trim().min(4).max(80),
  items: z
    .array(
      z.object({
        tierId: z.string().trim().min(4).max(80),
        qty: z.number().int().min(1).max(10),
      })
    )
    .min(1)
    .max(10),
});

export const joinQueueSchema = z.object({
  eventId: z.string().trim().min(4).max(80),
});

export const sagaEventSchema = z.object({
  messageId: z.string().trim().min(4).max(120),
  eventType: z.enum([
    "PaymentCaptured",
    "PaymentFailed",
    "ReservationExpired",
    "TicketsIssued",
    "TicketIssueFailed",
    "PaymentRefunded",
  ]),
  payload: z
    .object({
      razorpayPaymentId: z.string().optional(),
      reason: z.string().optional(),
      autoConfirm: z.boolean().optional(),
    })
    .default({}),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type SagaEventInput = z.infer<typeof sagaEventSchema>;
