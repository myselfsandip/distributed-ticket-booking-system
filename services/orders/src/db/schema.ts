import { sql } from "drizzle-orm";
import {
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  varchar,
} from "drizzle-orm/pg-core";
import { nanoid } from "nanoid";

export const orderStatusEnum = pgEnum("order_status", [
  "PENDING",
  "CONFIRMED",
  "EXPIRED",
  "REFUNDED",
  "FAILED",
]);

export const sagaStepEnum = pgEnum("saga_step", [
  "CREATED",
  "RESERVING",
  "RESERVED",
  "PAYMENT_PENDING",
  "PAID",
  "COMMITTING",
  "ISSUING_TICKETS",
  "CONFIRMED",
  "FAILED",
  "RELEASING",
  "EXPIRED",
  "REFUNDING",
  "REFUNDED",
]);

export type SagaStep = (typeof sagaStepEnum.enumValues)[number];
export type OrderStatus = (typeof orderStatusEnum.enumValues)[number];

export interface SagaTimelineEntry {
  step: SagaStep;
  label: string;
  detail: string;
  timestamp: string;
}

export const orders = pgTable(
  "orders",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => `ord_${nanoid(12).toUpperCase()}`),
    userId: text("user_id").notNull(),
    userEmail: varchar("user_email", { length: 255 }).notNull().default("customer@passflow.dev"),
    eventId: text("event_id").notNull(),
    eventTitle: varchar("event_title", { length: 160 }).notNull(),
    eventVenue: varchar("event_venue", { length: 240 }).notNull(),
    eventStartsAt: timestamp("event_starts_at", { withTimezone: true }).notNull(),
    status: orderStatusEnum("status").default("PENDING").notNull(),
    sagaStep: sagaStepEnum("saga_step").default("CREATED").notNull(),
    totalPaise: integer("total_paise").notNull().default(0),
    idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
    queueToken: text("queue_token"),
    reservationExpiresAt: timestamp("reservation_expires_at", { withTimezone: true }).notNull(),
    razorpayOrderId: text("razorpay_order_id"),
    razorpayPaymentId: text("razorpay_payment_id"),
    timeline: jsonb("timeline").$type<SagaTimelineEntry[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("orders_user_id_idx").on(table.userId),
    index("orders_event_id_idx").on(table.eventId),
    index("orders_status_saga_idx").on(table.status, table.sagaStep),
    index("orders_created_at_idx").on(table.createdAt),
  ]
);

export const orderItems = pgTable(
  "order_items",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => `oi_${nanoid(12)}`),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    tierId: text("tier_id").notNull(),
    tierName: varchar("tier_name", { length: 120 }).notNull(),
    qty: integer("qty").notNull(),
    unitPricePaise: integer("unit_price_paise").notNull(),
  },
  (table) => [index("order_items_order_id_idx").on(table.orderId)]
);

// Client request idempotency table (key + user_id)
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    key: varchar("key", { length: 128 }).notNull(),
    userId: text("user_id").notNull(),
    requestHash: text("request_hash").notNull(),
    responseBody: jsonb("response_body").$type<Record<string, unknown>>().notNull(),
    statusCode: integer("status_code").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.key, table.userId] })]
);

// Transactional outbox — written atomically with saga state transitions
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
    index("orders_outbox_unsent_idx")
      .on(table.createdAt)
      .where(sql`${table.sentAt} IS NULL`),
  ]
);

// Idempotent consumer inbox
export const inbox = pgTable("inbox", {
  messageId: text("message_id").primaryKey(),
  eventType: varchar("event_type", { length: 80 }).notNull(),
  processedAt: timestamp("processed_at", { withTimezone: true }).defaultNow().notNull(),
});

export type OrderRow = typeof orders.$inferSelect;
export type OrderItemRow = typeof orderItems.$inferSelect;
