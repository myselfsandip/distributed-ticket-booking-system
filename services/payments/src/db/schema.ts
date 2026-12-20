import { sql } from "drizzle-orm";
import {
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  varchar,
} from "drizzle-orm/pg-core";
import { nanoid } from "nanoid";

export const paymentStatusEnum = pgEnum("payment_status", [
  "CREATED",
  "AUTHORIZED",
  "CAPTURED",
  "FAILED",
  "REFUNDED",
]);

export const refundStatusEnum = pgEnum("refund_status", [
  "REQUESTED",
  "PROCESSED",
  "FAILED",
]);

export const payments = pgTable(
  "payments",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => `pay_${nanoid(14)}`),
    orderId: text("order_id").notNull().unique(),
    razorpayOrderId: text("razorpay_order_id").notNull().unique(),
    razorpayPaymentId: text("razorpay_payment_id"),
    status: paymentStatusEnum("status").default("CREATED").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    currency: varchar("currency", { length: 8 }).default("INR").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("payments_order_id_idx").on(table.orderId)]
);

// Deduplicate Razorpay webhooks by x-razorpay-event-id header
export const webhookEvents = pgTable("webhook_events", {
  eventId: text("event_id").primaryKey(),
  type: varchar("type", { length: 100 }).notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
});

export const refunds = pgTable(
  "refunds",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => `rfd_${nanoid(14)}`),
    paymentId: text("payment_id")
      .notNull()
      .references(() => payments.id, { onDelete: "restrict" }),
    razorpayRefundId: text("razorpay_refund_id"),
    status: refundStatusEnum("status").default("REQUESTED").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("refunds_payment_id_idx").on(table.paymentId)]
);

export const outbox = pgTable(
  "outbox",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => `msg_${nanoid(16)}`),
    aggregateId: text("aggregate_id").notNull(),
    topic: varchar("topic", { length: 80 }).notNull(),
    eventType: varchar("event_type", { length: 80 }).notNull(),
    correlationId: varchar("correlation_id", { length: 64 }),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (table) => [
    index("payments_outbox_unsent_idx")
      .on(table.createdAt)
      .where(sql`${table.sentAt} IS NULL`),
  ]
);

export const inbox = pgTable("inbox", {
  messageId: text("message_id").primaryKey(),
  eventType: varchar("event_type", { length: 80 }).notNull(),
  processedAt: timestamp("processed_at", { withTimezone: true }).defaultNow().notNull(),
});

export type PaymentRow = typeof payments.$inferSelect;
export type RefundRow = typeof refunds.$inferSelect;
