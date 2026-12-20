import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { Env } from "../config/env.config.js";
import { logger } from "../config/logger.js";
import { db } from "../db/index.js";
import {
  admissions,
  devices,
  inbox,
  outbox,
  scanEvents,
  tickets,
} from "../db/schema.js";
import { ForbiddenException, NotFoundException } from "../utils/app-error.js";
import { getPublicKeyPem, signQrTicket, verifyQrTicket } from "../utils/ed25519.js";

const serializeTicket = (
  t: typeof tickets.$inferSelect,
  admission?: typeof admissions.$inferSelect
) => ({
  ...t,
  eventStartsAt: t.eventStartsAt.toISOString(),
  createdAt: t.createdAt.toISOString(),
  updatedAt: t.updatedAt.toISOString(),
  admittedAt: admission?.admittedAt.toISOString(),
  admittedGate: admission?.gateId,
});

export const issueTicketsForOrder = async (input: {
  messageId: string;
  orderId: string;
  eventId: string;
  eventTitle: string;
  eventVenue: string;
  eventCity: string;
  eventStartsAt: string;
  ownerUserId: string;
  ownerEmail: string;
  items: Array<{ tierId: string; tierName: string; qty: number }>;
  correlationId?: string;
}) => {
  const issued = await db.transaction(async (tx) => {
    const insertedInbox = await tx
      .insert(inbox)
      .values({ messageId: input.messageId, eventType: "IssueTickets" })
      .onConflictDoNothing()
      .returning({ messageId: inbox.messageId });

    if (insertedInbox.length === 0) {
      const existing = await tx
        .select()
        .from(tickets)
        .where(eq(tickets.orderId, input.orderId));
      return { duplicate: true, tickets: existing };
    }

    const created = [];
    for (const item of input.items) {
      for (let q = 0; q < item.qty; q++) {
        const ticketId = `tkt_${nanoid(8).toUpperCase()}`;
        const { signedPayload, qrSignature } = signQrTicket({
          ticketId,
          eventId: input.eventId,
          tierName: item.tierName,
          version: 1,
        });

        const [row] = await tx
          .insert(tickets)
          .values({
            id: ticketId,
            orderId: input.orderId,
            eventId: input.eventId,
            eventTitle: input.eventTitle,
            eventVenue: input.eventVenue,
            eventCity: input.eventCity,
            eventStartsAt: new Date(input.eventStartsAt),
            tierId: item.tierId,
            tierName: item.tierName,
            ownerUserId: input.ownerUserId,
            ownerEmail: input.ownerEmail,
            status: "VALID",
            version: 1,
            signedPayload,
            qrSignature,
          })
          .returning();

        created.push(row);
      }
    }

    await tx.insert(outbox).values({
      aggregateId: input.orderId,
      topic: "ticket.events",
      eventType: "TicketsIssued",
      correlationId: input.correlationId ?? input.orderId,
      payload: {
        orderId: input.orderId,
        eventId: input.eventId,
        ticketIds: created.map((c) => c.id),
      },
    });

    return { duplicate: false, tickets: created };
  });

  // When Kafka is disabled, fall back to direct internal HTTP callback.
  // When Kafka is enabled, the outbox relay publishes TicketsIssued to ticket.events.
  if (!Env.KAFKA_ENABLED && !issued.duplicate) {
    fetch(
      `${Env.ORDERS_SERVICE_URL.replace(/\/$/, "")}/internal/orders/${encodeURIComponent(input.orderId)}/events`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-internal-secret": Env.INTERNAL_GATEWAY_SECRET,
          ...(input.correlationId ? { "x-correlation-id": input.correlationId } : {}),
        },
        body: JSON.stringify({
          messageId: `tkt_issued_${input.orderId}`,
          eventType: "TicketsIssued",
          payload: {},
        }),
      }
    ).catch((err) => {
      logger.warn("Failed to notify orders of TicketsIssued", {
        orderId: input.orderId,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  }

  return {
    duplicate: issued.duplicate,
    tickets: issued.tickets.map((t) => serializeTicket(t)),
  };
};

export const listUserTickets = async (userId: string) => {
  const rows = await db
    .select()
    .from(tickets)
    .where(eq(tickets.ownerUserId, userId))
    .orderBy(desc(tickets.createdAt));

  if (rows.length === 0) return [];
  const adms = await db
    .select()
    .from(admissions)
    .where(inArray(admissions.ticketId, rows.map((r) => r.id)));
  const admMap = new Map(adms.map((a) => [a.ticketId, a]));

  return rows.map((r) => serializeTicket(r, admMap.get(r.id)));
};

export const getTicketQr = async (ticketId: string, requester: { id: string; role: string }) => {
  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
  if (!ticket) {
    throw new NotFoundException(`Ticket '${ticketId}' not found`);
  }
  if (ticket.ownerUserId !== requester.id && requester.role !== "admin") {
    throw new ForbiddenException("Only the ticket owner can access this QR code");
  }
  return {
    ticketId: ticket.id,
    version: ticket.version,
    status: ticket.status,
    signedPayload: ticket.signedPayload,
    qrSignature: ticket.qrSignature,
    publicKeyPem: getPublicKeyPem(),
  };
};

export const transferTicket = async (
  ticketId: string,
  requester: { id: string; role: string },
  recipientEmail: string
) => {
  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
  if (!ticket) {
    throw new NotFoundException(`Ticket '${ticketId}' not found`);
  }
  if (ticket.ownerUserId !== requester.id && requester.role !== "admin") {
    throw new ForbiddenException("Only the ticket owner can transfer this ticket");
  }
  if (ticket.status !== "VALID") {
    throw new ForbiddenException("Only valid unused tickets can be transferred");
  }

  const nextVersion = ticket.version + 1;
  const { signedPayload, qrSignature } = signQrTicket({
    ticketId: ticket.id,
    eventId: ticket.eventId,
    tierName: ticket.tierName,
    version: nextVersion,
  });

  const [updated] = await db.transaction(async (tx) => {
    const res = await tx
      .update(tickets)
      .set({
        ownerEmail: recipientEmail.toLowerCase(),
        version: nextVersion,
        signedPayload,
        qrSignature,
        updatedAt: new Date(),
      })
      .where(and(eq(tickets.id, ticket.id), eq(tickets.version, ticket.version)))
      .returning();

    await tx.insert(outbox).values({
      aggregateId: ticket.id,
      topic: "ticket.events",
      eventType: "TicketTransferred",
      payload: {
        ticketId: ticket.id,
        recipientEmail: recipientEmail.toLowerCase(),
        version: nextVersion,
      },
    });

    return res;
  });

  return serializeTicket(updated);
};

export const registerDevice = async (input: {
  id: string;
  gateId: string;
  name: string;
  publicKey?: string;
  clockOffsetMs?: number;
}) => {
  const [row] = await db
    .insert(devices)
    .values({
      id: input.id,
      gateId: input.gateId,
      name: input.name,
      publicKey: input.publicKey ?? null,
      clockOffsetMs: input.clockOffsetMs ?? 0,
    })
    .onConflictDoUpdate({
      target: devices.id,
      set: {
        gateId: input.gateId,
        name: input.name,
        clockOffsetMs: input.clockOffsetMs ?? 0,
      },
    })
    .returning();
  return row;
};

export const getEventManifest = async (eventId: string) => {
  const rows = await db
    .select({
      id: tickets.id,
      tierId: tickets.tierId,
      tierName: tickets.tierName,
      status: tickets.status,
      version: tickets.version,
    })
    .from(tickets)
    .where(eq(tickets.eventId, eventId));

  const adms = await db
    .select()
    .from(admissions)
    .where(eq(admissions.eventId, eventId));

  return {
    eventId,
    generatedAt: new Date().toISOString(),
    publicKeyPem: getPublicKeyPem(),
    tickets: rows,
    admissions: adms.map((a) => ({
      ticketId: a.ticketId,
      gateId: a.gateId,
      admittedAt: a.admittedAt.toISOString(),
    })),
  };
};

export const verifyAndAdmitOnline = async (input: {
  qrPayload: string;
  gateId: string;
  deviceId: string;
}) => {
  const now = new Date();
  const verification = verifyQrTicket(input.qrPayload);

  if (!verification.valid) {
    const [scan] = await db
      .insert(scanEvents)
      .values({
        ticketId: input.qrPayload.slice(0, 24),
        eventId: "unknown",
        eventTitle: "Unknown Event",
        tierName: "—",
        gateId: input.gateId,
        deviceId: input.deviceId,
        scannedAtDevice: now,
        result: "INVALID_SIGNATURE",
        note: verification.reason,
        offline: "false",
      })
      .returning();
    return { ...scan, scannedAtDevice: scan.scannedAtDevice.toISOString(), receivedAt: scan.receivedAt.toISOString(), offline: false, synced: true };
  }

  const { tid, v } = verification.payload;
  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, tid)).limit(1);
  if (!ticket) {
    const [scan] = await db
      .insert(scanEvents)
      .values({
        ticketId: tid,
        eventId: verification.payload.eid,
        eventTitle: "Unknown Pass",
        tierName: verification.payload.tier,
        gateId: input.gateId,
        deviceId: input.deviceId,
        scannedAtDevice: now,
        result: "INVALID_SIGNATURE",
        note: "Ticket not found in database",
        offline: "false",
      })
      .returning();
    return { ...scan, scannedAtDevice: scan.scannedAtDevice.toISOString(), receivedAt: scan.receivedAt.toISOString(), offline: false, synced: true };
  }

  if (v !== ticket.version) {
    const [scan] = await db
      .insert(scanEvents)
      .values({
        ticketId: ticket.id,
        eventId: ticket.eventId,
        eventTitle: ticket.eventTitle,
        tierName: ticket.tierName,
        gateId: input.gateId,
        deviceId: input.deviceId,
        scannedAtDevice: now,
        result: "VERSION_MISMATCH",
        note: `Presented v${v}, active pass is v${ticket.version} (transferred)`,
        offline: "false",
      })
      .returning();
    return { ...scan, scannedAtDevice: scan.scannedAtDevice.toISOString(), receivedAt: scan.receivedAt.toISOString(), offline: false, synced: true };
  }

  // Atomic single-use check-in: INSERT ... ON CONFLICT (ticket_id) DO NOTHING RETURNING ticket_id
  const outcome = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(admissions)
      .values({
        ticketId: ticket.id,
        eventId: ticket.eventId,
        gateId: input.gateId,
        deviceId: input.deviceId,
        admittedAt: now,
      })
      .onConflictDoNothing({ target: admissions.ticketId })
      .returning({ ticketId: admissions.ticketId });

    if (inserted.length === 1) {
      await tx
        .update(tickets)
        .set({ status: "ADMITTED", updatedAt: now })
        .where(eq(tickets.id, ticket.id));

      const [scan] = await tx
        .insert(scanEvents)
        .values({
          ticketId: ticket.id,
          eventId: ticket.eventId,
          eventTitle: ticket.eventTitle,
          tierName: ticket.tierName,
          gateId: input.gateId,
          deviceId: input.deviceId,
          scannedAtDevice: now,
          result: "ADMITTED",
          note: "Ed25519 verified & admitted atomically",
          offline: "false",
        })
        .returning();
      return scan;
    }

    const [existing] = await tx
      .select()
      .from(admissions)
      .where(eq(admissions.ticketId, ticket.id))
      .limit(1);

    const [scan] = await tx
      .insert(scanEvents)
      .values({
        ticketId: ticket.id,
        eventId: ticket.eventId,
        eventTitle: ticket.eventTitle,
        tierName: ticket.tierName,
        gateId: input.gateId,
        deviceId: input.deviceId,
        scannedAtDevice: now,
        result: "ALREADY_USED",
        note: existing
          ? `Already admitted at ${existing.gateId} (${existing.admittedAt.toISOString()})`
          : "Ticket already admitted",
        offline: "false",
      })
      .returning();
    return scan;
  });

  return {
    ...outcome,
    scannedAtDevice: outcome.scannedAtDevice.toISOString(),
    receivedAt: outcome.receivedAt.toISOString(),
    offline: false,
    synced: true,
  };
};

export const syncOfflineScans = async (
  deviceId: string,
  scans: Array<{
    ticketId: string;
    gateId: string;
    scannedAtDevice: string;
  }>
) => {
  const [device] = await db.select().from(devices).where(eq(devices.id, deviceId)).limit(1);
  const offsetMs = device?.clockOffsetMs ?? 0;

  // Earliest adjusted timestamp wins
  const ordered = [...scans].sort(
    (a, b) =>
      new Date(a.scannedAtDevice).getTime() - offsetMs -
      (new Date(b.scannedAtDevice).getTime() - offsetMs)
  );

  let admitted = 0;
  let duplicatesFlagged = 0;

  for (const item of ordered) {
    const [ticket] = await db.select().from(tickets).where(eq(tickets.id, item.ticketId)).limit(1);
    const adjusted = new Date(new Date(item.scannedAtDevice).getTime() - offsetMs);

    const inserted = await db
      .insert(admissions)
      .values({
        ticketId: item.ticketId,
        eventId: ticket?.eventId ?? "unknown",
        gateId: item.gateId,
        deviceId,
        admittedAt: adjusted,
      })
      .onConflictDoNothing({ target: admissions.ticketId })
      .returning({ ticketId: admissions.ticketId });

    if (inserted.length === 1) {
      admitted += 1;
      if (ticket) {
        await db.update(tickets).set({ status: "ADMITTED", updatedAt: new Date() }).where(eq(tickets.id, ticket.id));
      }
      await db.insert(scanEvents).values({
        ticketId: item.ticketId,
        eventId: ticket?.eventId ?? "unknown",
        eventTitle: ticket?.eventTitle ?? "Unknown Event",
        tierName: ticket?.tierName ?? "—",
        gateId: item.gateId,
        deviceId,
        scannedAtDevice: adjusted,
        result: "ADMITTED",
        note: "Synced from offline queue — admission recorded",
        offline: "true",
      });
    } else {
      duplicatesFlagged += 1;
      const [existing] = await db
        .select()
        .from(admissions)
        .where(eq(admissions.ticketId, item.ticketId))
        .limit(1);

      await db.insert(scanEvents).values({
        ticketId: item.ticketId,
        eventId: ticket?.eventId ?? "unknown",
        eventTitle: ticket?.eventTitle ?? "Unknown Event",
        tierName: ticket?.tierName ?? "—",
        gateId: item.gateId,
        deviceId,
        scannedAtDevice: adjusted,
        result: "DUPLICATE_ADMISSION",
        note: existing
          ? `Offline conflict: earliest scan at ${existing.gateId} won`
          : "Offline duplicate flagged for review",
        offline: "true",
      });
    }
  }

  return { syncedCount: ordered.length, admitted, duplicatesFlagged };
};

export const getLiveEventStats = async (eventId: string) => {
  const gateRows = await db.execute(sql`
    SELECT gate_id, COUNT(*)::int AS count
    FROM admissions
    WHERE event_id = ${eventId}
    GROUP BY gate_id
    ORDER BY gate_id ASC
  `);

  const [totals] = await db
    .select({
      totalTickets: sql<number>`COUNT(*)::int`,
    })
    .from(tickets)
    .where(eq(tickets.eventId, eventId));

  const [dupCount] = await db
    .select({
      duplicates: sql<number>`COUNT(*)::int`,
    })
    .from(scanEvents)
    .where(and(eq(scanEvents.eventId, eventId), eq(scanEvents.result, "DUPLICATE_ADMISSION")));

  return {
    eventId,
    totalTickets: totals?.totalTickets ?? 0,
    duplicatesFlagged: dupCount?.duplicates ?? 0,
    gates: gateRows.rows as Array<{ gate_id: string; count: number }>,
    timestamp: new Date().toISOString(),
  };
};
