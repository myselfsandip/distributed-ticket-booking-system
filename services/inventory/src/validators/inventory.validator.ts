import { z } from "zod";

const tierInputSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(400).default(""),
  pricePaise: z.number().int().nonnegative(),
  total: z.number().int().positive().max(1_000_000),
  perks: z.array(z.string().trim().min(1).max(80)).default([]),
});

export const createEventSchema = z.object({
  title: z.string().trim().min(3).max(160),
  subtitle: z.string().trim().min(3).max(280),
  description: z.string().trim().min(3).max(5000),
  category: z.enum(["Music", "Tech", "Comedy", "Design", "Sports"]),
  venue: z.string().trim().min(2).max(200),
  city: z.string().trim().min(2).max(100),
  startsAt: z.string().datetime(),
  doorsOpenAt: z.string().datetime().optional(),
  onSaleAt: z.string().datetime().optional(),
  waitingRoomEnabled: z.boolean().default(false),
  coverImage: z
    .string()
    .url()
    .default(
      "https://images.unsplash.com/photo-1501281668745-f7f57925c3b4?auto=format&fit=crop&w=1400&q=85"
    ),
  gates: z.array(z.string().trim().min(1).max(80)).min(1).default(["Gate A · Main Entry"]),
  organizerName: z.string().trim().min(2).max(120).optional(),
  tiers: z.array(tierInputSchema).min(1).max(10),
});

export const updateEventSchema = z.object({
  title: z.string().trim().min(3).max(160).optional(),
  subtitle: z.string().trim().min(3).max(280).optional(),
  description: z.string().trim().min(3).max(5000).optional(),
  status: z.enum(["ON_SALE", "QUEUE_LIVE", "UPCOMING", "SOLD_OUT"]).optional(),
  waitingRoomEnabled: z.boolean().optional(),
  venue: z.string().trim().min(2).max(200).optional(),
  city: z.string().trim().min(2).max(100).optional(),
});

export const reserveStockSchema = z.object({
  orderId: z.string().trim().min(4).max(80),
  eventId: z.string().trim().min(4).max(80),
  messageId: z.string().trim().min(4).max(120).optional(),
  ttlMinutes: z.number().int().min(1).max(30).optional(),
  items: z
    .array(
      z.object({
        tierId: z.string().trim().min(4).max(80),
        qty: z.number().int().min(1).max(20),
      })
    )
    .min(1)
    .max(10),
});

export const transitionReservationSchema = z.object({
  messageId: z.string().trim().min(4).max(120).optional(),
  reason: z.string().trim().max(200).optional(),
});

export type CreateEventInput = z.infer<typeof createEventSchema>;
export type UpdateEventInput = z.infer<typeof updateEventSchema>;
export type ReserveStockInput = z.infer<typeof reserveStockSchema>;
