import { sql } from "drizzle-orm";
import {
  boolean,
  check,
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

export const eventStatusEnum = pgEnum("event_status", [
  "ON_SALE",
  "QUEUE_LIVE",
  "UPCOMING",
  "SOLD_OUT",
]);

export const eventCategoryEnum = pgEnum("event_category", [
  "Music",
  "Tech",
  "Comedy",
  "Design",
  "Sports",
]);

export const reservationStatusEnum = pgEnum("reservation_status", [
  "HELD",
  "COMMITTED",
  "RELEASED",
  "EXPIRED",
]);

export const events = pgTable(
  "events",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => `evt_${nanoid(12)}`),
    organizerId: text("organizer_id").notNull(),
    organizerName: varchar("organizer_name", { length: 120 }).notNull(),
    title: varchar("title", { length: 160 }).notNull(),
    subtitle: varchar("subtitle", { length: 280 }).notNull(),
    description: text("description").notNull(),
    category: eventCategoryEnum("category").notNull(),
    venue: varchar("venue", { length: 200 }).notNull(),
    city: varchar("city", { length: 100 }).notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    doorsOpenAt: timestamp("doors_open_at", { withTimezone: true }).notNull(),
    onSaleAt: timestamp("on_sale_at", { withTimezone: true }).notNull(),
    status: eventStatusEnum("status").default("ON_SALE").notNull(),
    waitingRoomEnabled: boolean("waiting_room_enabled").default(false).notNull(),
    coverImage: text("cover_image").notNull(),
    gates: jsonb("gates").$type<string[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("events_status_idx").on(table.status),
    index("events_city_idx").on(table.city),
    index("events_starts_at_idx").on(table.startsAt),
  ]
);

export const ticketTiers = pgTable(
  "ticket_tiers",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => `tier_${nanoid(12)}`),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 120 }).notNull(),
    description: text("description").notNull().default(""),
    pricePaise: integer("price_paise").notNull(),
    total: integer("total").notNull(),
    available: integer("available").notNull(),
    reserved: integer("reserved").notNull().default(0),
    sold: integer("sold").notNull().default(0),
    perks: jsonb("perks").$type<string[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("ticket_tiers_event_id_idx").on(table.eventId),
    check("tier_price_non_negative", sql`${table.pricePaise} >= 0`),
    check("tier_total_positive", sql`${table.total} > 0`),
    check("tier_available_non_negative", sql`${table.available} >= 0`),
    check("tier_reserved_non_negative", sql`${table.reserved} >= 0`),
    check("tier_sold_non_negative", sql`${table.sold} >= 0`),
    check(
      "tier_stock_invariant",
      sql`${table.sold} + ${table.reserved} + ${table.available} = ${table.total}`
    ),
  ]
);

export const reservations = pgTable(
  "reservations",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => `rsv_${nanoid(14)}`),
    orderId: text("order_id").notNull(),
    tierId: text("tier_id")
      .notNull()
      .references(() => ticketTiers.id, { onDelete: "restrict" }),
    qty: integer("qty").notNull(),
    status: reservationStatusEnum("status").default("HELD").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("reservations_order_id_idx").on(table.orderId),
    index("reservations_tier_id_idx").on(table.tierId),
    index("reservations_status_expires_idx").on(table.status, table.expiresAt),
    check("reservation_qty_positive", sql`${table.qty} > 0`),
  ]
);

// Transactional outbox — written atomically with stock changes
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
    index("inventory_outbox_unsent_idx")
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

export type EventRow = typeof events.$inferSelect;
export type TicketTierRow = typeof ticketTiers.$inferSelect;
export type ReservationRow = typeof reservations.$inferSelect;
export type EventStatus = (typeof eventStatusEnum.enumValues)[number];
export type EventCategory = (typeof eventCategoryEnum.enumValues)[number];
