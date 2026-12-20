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

export const ticketStatusEnum = pgEnum("ticket_status", [
  "VALID",
  "ADMITTED",
  "TRANSFERRED",
  "REFUNDED",
]);

export const scanResultEnum = pgEnum("scan_result", [
  "ADMITTED",
  "ALREADY_USED",
  "INVALID_SIGNATURE",
  "VERSION_MISMATCH",
  "QUEUED_OFFLINE",
  "DUPLICATE_ADMISSION",
]);

export const tickets = pgTable(
  "tickets",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => `tkt_${nanoid(8).toUpperCase()}`),
    orderId: text("order_id").notNull(),
    eventId: text("event_id").notNull(),
    eventTitle: varchar("event_title", { length: 160 }).notNull(),
    eventVenue: varchar("event_venue", { length: 200 }).notNull(),
    eventCity: varchar("event_city", { length: 100 }).notNull(),
    eventStartsAt: timestamp("event_starts_at", { withTimezone: true }).notNull(),
    tierId: text("tier_id").notNull(),
    tierName: varchar("tier_name", { length: 120 }).notNull(),
    ownerUserId: text("owner_user_id").notNull(),
    ownerEmail: varchar("owner_email", { length: 255 }).notNull(),
    status: ticketStatusEnum("status").default("VALID").notNull(),
    version: integer("version").default(1).notNull(),
    signedPayload: text("signed_payload").notNull(),
    qrSignature: text("qr_signature").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("tickets_owner_idx").on(table.ownerUserId),
    index("tickets_event_idx").on(table.eventId),
    index("tickets_order_idx").on(table.orderId),
  ]
);

export const devices = pgTable("devices", {
  id: text("id").primaryKey(),
  gateId: varchar("gate_id", { length: 100 }).notNull(),
  name: varchar("name", { length: 120 }).notNull(),
  publicKey: text("public_key"),
  clockOffsetMs: integer("clock_offset_ms").default(0).notNull(),
  registeredAt: timestamp("registered_at", { withTimezone: true }).defaultNow().notNull(),
});

// Single-use gate check-in guarantee: PRIMARY KEY on ticket_id
export const admissions = pgTable("admissions", {
  ticketId: text("ticket_id").primaryKey(),
  eventId: text("event_id").notNull(),
  gateId: varchar("gate_id", { length: 100 }).notNull(),
  deviceId: text("device_id").notNull(),
  admittedAt: timestamp("admitted_at", { withTimezone: true }).defaultNow().notNull(),
});

export const scanEvents = pgTable(
  "scan_events",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => `scn_${nanoid(12)}`),
    ticketId: text("ticket_id").notNull(),
    eventId: text("event_id").notNull(),
    eventTitle: varchar("event_title", { length: 160 }).notNull(),
    tierName: varchar("tier_name", { length: 120 }).notNull(),
    gateId: varchar("gate_id", { length: 100 }).notNull(),
    deviceId: text("device_id").notNull(),
    scannedAtDevice: timestamp("scanned_at_device", { withTimezone: true }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
    result: scanResultEnum("result").notNull(),
    note: text("note"),
    offline: text("offline").default("false").notNull(),
  },
  (table) => [
    index("scan_events_ticket_idx").on(table.ticketId),
    index("scan_events_event_idx").on(table.eventId),
    index("scan_events_result_idx").on(table.result),
  ]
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
    index("tickets_outbox_unsent_idx")
      .on(table.createdAt)
      .where(sql`${table.sentAt} IS NULL`),
  ]
);

export const inbox = pgTable("inbox", {
  messageId: text("message_id").primaryKey(),
  eventType: varchar("event_type", { length: 80 }).notNull(),
  processedAt: timestamp("processed_at", { withTimezone: true }).defaultNow().notNull(),
});
