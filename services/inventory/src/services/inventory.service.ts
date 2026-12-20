import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";
import { Env } from "../config/env.config.js";
import { logger } from "../config/logger.js";
import { db } from "../db/index.js";
import {
  events,
  inbox,
  outbox,
  reservations,
  ticketTiers,
  type EventRow,
  type TicketTierRow,
} from "../db/schema.js";
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "../utils/app-error.js";
import { ErrorCodeEnum } from "../utils/error-code.enum.js";
import {
  compensateRedisStock,
  setRedisStockCounter,
  tryRedisReserve,
} from "../utils/redis.js";
import type {
  CreateEventInput,
  ReserveStockInput,
  UpdateEventInput,
} from "../validators/inventory.validator.js";

export interface EventWithTiers extends Omit<EventRow, "startsAt" | "doorsOpenAt" | "onSaleAt" | "createdAt" | "updatedAt"> {
  startsAt: string;
  doorsOpenAt: string;
  onSaleAt: string;
  createdAt: string;
  updatedAt: string;
  tiers: Array<
    Omit<TicketTierRow, "createdAt" | "updatedAt"> & {
      createdAt: string;
      updatedAt: string;
    }
  >;
}

const serializeEvent = (evt: EventRow, tiers: TicketTierRow[]): EventWithTiers => ({
  ...evt,
  startsAt: evt.startsAt.toISOString(),
  doorsOpenAt: evt.doorsOpenAt.toISOString(),
  onSaleAt: evt.onSaleAt.toISOString(),
  createdAt: evt.createdAt.toISOString(),
  updatedAt: evt.updatedAt.toISOString(),
  tiers: tiers.map((t) => ({
    ...t,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  })),
});

export const listEvents = async (filters?: {
  category?: string;
  city?: string;
  search?: string;
}): Promise<EventWithTiers[]> => {
  const allEvents = await db.select().from(events).orderBy(asc(events.startsAt));
  if (allEvents.length === 0) return [];

  const eventIds = allEvents.map((e) => e.id);
  const allTiers = await db
    .select()
    .from(ticketTiers)
    .where(inArray(ticketTiers.eventId, eventIds))
    .orderBy(asc(ticketTiers.pricePaise));

  const tierMap = new Map<string, TicketTierRow[]>();
  for (const tier of allTiers) {
    const list = tierMap.get(tier.eventId) ?? [];
    list.push(tier);
    tierMap.set(tier.eventId, list);
  }

  let result = allEvents.map((e) => serializeEvent(e, tierMap.get(e.id) ?? []));

  if (filters?.category && filters.category !== "All") {
    result = result.filter((e) => e.category === filters.category);
  }
  if (filters?.city) {
    const c = filters.city.toLowerCase();
    result = result.filter((e) => e.city.toLowerCase().includes(c));
  }
  if (filters?.search) {
    const q = filters.search.toLowerCase();
    result = result.filter(
      (e) =>
        e.title.toLowerCase().includes(q) ||
        e.venue.toLowerCase().includes(q) ||
        e.city.toLowerCase().includes(q) ||
        e.organizerName.toLowerCase().includes(q)
    );
  }

  return result;
};

export const getEventById = async (eventId: string): Promise<EventWithTiers> => {
  const [evt] = await db.select().from(events).where(eq(events.id, eventId)).limit(1);
  if (!evt) {
    throw new NotFoundException(`Event '${eventId}' not found`);
  }
  const tiers = await db
    .select()
    .from(ticketTiers)
    .where(eq(ticketTiers.eventId, evt.id))
    .orderBy(asc(ticketTiers.pricePaise));
  return serializeEvent(evt, tiers);
};

export const createEvent = async (
  input: CreateEventInput,
  organizer: { id: string; name?: string }
): Promise<EventWithTiers> => {
  const startsAt = new Date(input.startsAt);
  const doorsOpenAt = input.doorsOpenAt
    ? new Date(input.doorsOpenAt)
    : new Date(startsAt.getTime() - 60 * 60 * 1000);
  const onSaleAt = input.onSaleAt ? new Date(input.onSaleAt) : new Date();

  const { createdEvent, createdTiers } = await db.transaction(async (tx) => {
    const [newEvent] = await tx
      .insert(events)
      .values({
        organizerId: organizer.id,
        organizerName: input.organizerName ?? organizer.name ?? "Passflow Organizer",
        title: input.title,
        subtitle: input.subtitle,
        description: input.description,
        category: input.category,
        venue: input.venue,
        city: input.city,
        startsAt,
        doorsOpenAt,
        onSaleAt,
        status: input.waitingRoomEnabled ? "QUEUE_LIVE" : "ON_SALE",
        waitingRoomEnabled: input.waitingRoomEnabled,
        coverImage: input.coverImage,
        gates: input.gates,
      })
      .returning();

    const newTiers = await tx
      .insert(ticketTiers)
      .values(
        input.tiers.map((tier) => ({
          eventId: newEvent.id,
          name: tier.name,
          description: tier.description,
          pricePaise: tier.pricePaise,
          total: tier.total,
          available: tier.total,
          reserved: 0,
          sold: 0,
          perks: tier.perks,
        }))
      )
      .returning();

    await tx.insert(outbox).values({
      aggregateId: newEvent.id,
      topic: "inventory.events",
      eventType: "EventCreated",
      payload: {
        eventId: newEvent.id,
        title: newEvent.title,
        tiersCount: newTiers.length,
      },
    });

    return { createdEvent: newEvent, createdTiers: newTiers };
  });

  await Promise.all(createdTiers.map((t) => setRedisStockCounter(t.id, t.available)));
  return serializeEvent(createdEvent, createdTiers);
};

export const updateEvent = async (
  eventId: string,
  input: UpdateEventInput
): Promise<EventWithTiers> => {
  const [updated] = await db
    .update(events)
    .set({
      ...input,
      updatedAt: new Date(),
    })
    .where(eq(events.id, eventId))
    .returning();

  if (!updated) {
    throw new NotFoundException(`Event '${eventId}' not found`);
  }

  const tiers = await db
    .select()
    .from(ticketTiers)
    .where(eq(ticketTiers.eventId, updated.id))
    .orderBy(asc(ticketTiers.pricePaise));

  return serializeEvent(updated, tiers);
};

export const reserveStock = async (
  input: ReserveStockInput,
  correlationId?: string
) => {
  const ttlMinutes = input.ttlMinutes ?? Env.RESERVATION_TTL_MINUTES;
  const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);

  // Deduplicate repeated tierIds inside one request
  const qtyByTier = new Map<string, number>();
  for (const item of input.items) {
    qtyByTier.set(item.tierId, (qtyByTier.get(item.tierId) ?? 0) + item.qty);
  }
  const normalizedItems = Array.from(qtyByTier.entries())
    .map(([tierId, qty]) => ({ tierId, qty }))
    // Lock tiers in deterministic sorted order to prevent deadlocks under concurrent load
    .sort((a, b) => a.tierId.localeCompare(b.tierId));

  // Layer 1: Redis Lua admission gate
  const decrementedInRedis: Array<{ tierId: string; qty: number }> = [];
  for (const item of normalizedItems) {
    const gate = await tryRedisReserve(item.tierId, item.qty);
    if (gate === "sold_out") {
      await Promise.all(decrementedInRedis.map((d) => compensateRedisStock(d.tierId, d.qty)));
      throw new ConflictException(
        "Requested tickets are sold out",
        ErrorCodeEnum.STOCK_INSUFFICIENT
      );
    }
    if (gate === "ok") {
      decrementedInRedis.push(item);
    }
  }

  // Layer 2: Postgres source of truth (conditional UPDATE + CHECK constraints + outbox)
  try {
    const result = await db.transaction(async (tx) => {
      if (input.messageId) {
        const insertedInbox = await tx
          .insert(inbox)
          .values({ messageId: input.messageId, eventType: "ReserveStock" })
          .onConflictDoNothing()
          .returning({ messageId: inbox.messageId });

        if (insertedInbox.length === 0) {
          const existing = await tx
            .select()
            .from(reservations)
            .where(eq(reservations.orderId, input.orderId));
          return { duplicate: true, reservations: existing, totalPaise: 0, event: null, lineItems: [] };
        }
      }

      const [evt] = await tx
        .select()
        .from(events)
        .where(eq(events.id, input.eventId))
        .limit(1);

      if (!evt) {
        throw new NotFoundException(`Event '${input.eventId}' not found`);
      }
      if (evt.status === "SOLD_OUT") {
        throw new ConflictException("Event is sold out", ErrorCodeEnum.STOCK_INSUFFICIENT);
      }
      if (evt.status === "UPCOMING") {
        throw new BadRequestException("Event is not on sale yet", ErrorCodeEnum.EVENT_NOT_ON_SALE);
      }

      let totalPaise = 0;
      const lineItems: Array<{
        tierId: string;
        tierName: string;
        qty: number;
        unitPricePaise: number;
      }> = [];
      const createdReservations = [];

      for (const item of normalizedItems) {
        const [updatedTier] = await tx
          .update(ticketTiers)
          .set({
            available: sql`${ticketTiers.available} - ${item.qty}`,
            reserved: sql`${ticketTiers.reserved} + ${item.qty}`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(ticketTiers.id, item.tierId),
              eq(ticketTiers.eventId, evt.id),
              gte(ticketTiers.available, item.qty)
            )
          )
          .returning();

        if (!updatedTier) {
          throw new ConflictException(
            `Insufficient stock for tier '${item.tierId}'`,
            ErrorCodeEnum.STOCK_INSUFFICIENT
          );
        }

        const [rsv] = await tx
          .insert(reservations)
          .values({
            orderId: input.orderId,
            tierId: item.tierId,
            qty: item.qty,
            status: "HELD",
            expiresAt,
          })
          .returning();

        createdReservations.push(rsv);
        totalPaise += updatedTier.pricePaise * item.qty;
        lineItems.push({
          tierId: updatedTier.id,
          tierName: updatedTier.name,
          qty: item.qty,
          unitPricePaise: updatedTier.pricePaise,
        });
      }

      // Write StockReserved event into transactional outbox atomically
      await tx.insert(outbox).values({
        aggregateId: input.orderId,
        topic: "inventory.events",
        eventType: "StockReserved",
        correlationId: correlationId ?? input.orderId,
        payload: {
          orderId: input.orderId,
          eventId: evt.id,
          totalPaise,
          expiresAt: expiresAt.toISOString(),
          items: lineItems,
        },
      });

      return {
        duplicate: false,
        reservations: createdReservations,
        totalPaise,
        event: {
          id: evt.id,
          title: evt.title,
          venue: `${evt.venue} · ${evt.city}`,
          startsAt: evt.startsAt.toISOString(),
        },
        lineItems,
      };
    });

    // If duplicate inbox hit, return Redis decrements we took before seeing inbox
    if (result.duplicate) {
      await Promise.all(decrementedInRedis.map((d) => compensateRedisStock(d.tierId, d.qty)));
    }

    return {
      orderId: input.orderId,
      expiresAt: expiresAt.toISOString(),
      totalPaise: result.totalPaise,
      event: result.event,
      items: result.lineItems,
      reservations: result.reservations,
      duplicate: result.duplicate,
    };
  } catch (err) {
    // Compensate Layer 1 Redis decrements if Postgres rejected or rolled back
    await Promise.all(decrementedInRedis.map((d) => compensateRedisStock(d.tierId, d.qty)));
    throw err;
  }
};

export const commitReservation = async (
  orderId: string,
  options?: { messageId?: string; correlationId?: string }
) => {
  return db.transaction(async (tx) => {
    if (options?.messageId) {
      const inserted = await tx
        .insert(inbox)
        .values({ messageId: options.messageId, eventType: "CommitStock" })
        .onConflictDoNothing()
        .returning({ messageId: inbox.messageId });
      if (inserted.length === 0) {
        return { orderId, status: "DUPLICATE_IGNORED", committedCount: 0 };
      }
    }

    const heldRows = await tx
      .select()
      .from(reservations)
      .where(and(eq(reservations.orderId, orderId), eq(reservations.status, "HELD")));

    if (heldRows.length === 0) {
      throw new ConflictException(
        `No active HELD reservation found for order '${orderId}'`,
        ErrorCodeEnum.RESERVATION_NOT_FOUND
      );
    }

    for (const row of heldRows) {
      await tx
        .update(ticketTiers)
        .set({
          reserved: sql`${ticketTiers.reserved} - ${row.qty}`,
          sold: sql`${ticketTiers.sold} + ${row.qty}`,
          updatedAt: new Date(),
        })
        .where(and(eq(ticketTiers.id, row.tierId), gte(ticketTiers.reserved, row.qty)));

      await tx
        .update(reservations)
        .set({ status: "COMMITTED", updatedAt: new Date() })
        .where(eq(reservations.id, row.id));
    }

    await tx.insert(outbox).values({
      aggregateId: orderId,
      topic: "inventory.events",
      eventType: "StockCommitted",
      correlationId: options?.correlationId ?? orderId,
      payload: {
        orderId,
        committedCount: heldRows.reduce((s, r) => s + r.qty, 0),
      },
    });

    return {
      orderId,
      status: "COMMITTED",
      committedCount: heldRows.reduce((s, r) => s + r.qty, 0),
    };
  });
};

export const releaseReservation = async (
  orderId: string,
  options?: { messageId?: string; reason?: string; correlationId?: string }
) => {
  const released = await db.transaction(async (tx) => {
    if (options?.messageId) {
      const inserted = await tx
        .insert(inbox)
        .values({ messageId: options.messageId, eventType: "ReleaseStock" })
        .onConflictDoNothing()
        .returning({ messageId: inbox.messageId });
      if (inserted.length === 0) {
        return { duplicate: true, rows: [] as Array<{ tierId: string; qty: number }> };
      }
    }

    const heldRows = await tx
      .select()
      .from(reservations)
      .where(and(eq(reservations.orderId, orderId), eq(reservations.status, "HELD")));

    if (heldRows.length === 0) {
      return { duplicate: false, rows: [] as Array<{ tierId: string; qty: number }> };
    }

    for (const row of heldRows) {
      await tx
        .update(ticketTiers)
        .set({
          reserved: sql`${ticketTiers.reserved} - ${row.qty}`,
          available: sql`${ticketTiers.available} + ${row.qty}`,
          updatedAt: new Date(),
        })
        .where(and(eq(ticketTiers.id, row.tierId), gte(ticketTiers.reserved, row.qty)));

      await tx
        .update(reservations)
        .set({ status: "RELEASED", updatedAt: new Date() })
        .where(eq(reservations.id, row.id));
    }

    await tx.insert(outbox).values({
      aggregateId: orderId,
      topic: "inventory.events",
      eventType: "StockReleased",
      correlationId: options?.correlationId ?? orderId,
      payload: {
        orderId,
        reason: options?.reason ?? "payment_failed_or_cancelled",
        releasedCount: heldRows.reduce((s, r) => s + r.qty, 0),
      },
    });

    return {
      duplicate: false,
      rows: heldRows.map((r) => ({ tierId: r.tierId, qty: r.qty })),
    };
  });

  await Promise.all(released.rows.map((r) => compensateRedisStock(r.tierId, r.qty)));

  return {
    orderId,
    status: released.duplicate ? "DUPLICATE_IGNORED" : "RELEASED",
    releasedCount: released.rows.reduce((s, r) => s + r.qty, 0),
  };
};

export const reconcileRedisFromPostgres = async (): Promise<number> => {
  const tiers = await db
    .select({ id: ticketTiers.id, available: ticketTiers.available })
    .from(ticketTiers);

  await Promise.all(tiers.map((t) => setRedisStockCounter(t.id, t.available)));
  logger.info(`Reconciled ${tiers.length} Redis stock counter(s) from Postgres`);
  return tiers.length;
};
