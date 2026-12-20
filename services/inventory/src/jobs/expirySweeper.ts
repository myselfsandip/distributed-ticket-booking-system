import { sql } from "drizzle-orm";
import { Env } from "../config/env.config.js";
import { logger } from "../config/logger.js";
import { db } from "../db/index.js";
import { outbox } from "../db/schema.js";
import { compensateRedisStock } from "../utils/redis.js";

interface ClaimedReservationRow {
  id: string;
  order_id: string;
  tier_id: string;
  qty: number;
}

/**
 * Claims expired HELD reservations using FOR UPDATE SKIP LOCKED
 * so multiple inventory service instances can safely run sweepers concurrently.
 */
export const sweepExpiredReservations = async (): Promise<number> => {
  const expired = await db.transaction(async (tx) => {
    const claimed = await tx.execute(sql`
      SELECT id, order_id, tier_id, qty
      FROM reservations
      WHERE status = 'HELD' AND expires_at <= NOW()
      ORDER BY expires_at ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${Env.SWEEPER_BATCH_SIZE}
    `);

    const rows = claimed.rows as unknown as ClaimedReservationRow[];
    if (rows.length === 0) return [];

    for (const row of rows) {
      await tx.execute(sql`
        UPDATE ticket_tiers
        SET
          reserved = reserved - ${row.qty},
          available = available + ${row.qty},
          updated_at = NOW()
        WHERE id = ${row.tier_id} AND reserved >= ${row.qty}
      `);

      await tx.execute(sql`
        UPDATE reservations
        SET status = 'EXPIRED', updated_at = NOW()
        WHERE id = ${row.id}
      `);

      await tx.insert(outbox).values({
        aggregateId: row.order_id,
        topic: "inventory.events",
        eventType: "ReservationExpired",
        correlationId: row.order_id,
        payload: {
          reservationId: row.id,
          orderId: row.order_id,
          tierId: row.tier_id,
          qty: row.qty,
        },
      });
    }

    return rows;
  });

  if (expired.length === 0) return 0;

  await Promise.all(expired.map((r) => compensateRedisStock(r.tier_id, r.qty)));

  // When Kafka is disabled, fall back to direct internal HTTP callback.
  // When Kafka is enabled, the outbox relay publishes ReservationExpired to inventory.events.
  if (!Env.KAFKA_ENABLED) {
    const uniqueOrderIds = Array.from(new Set(expired.map((r) => r.order_id)));
    for (const orderId of uniqueOrderIds) {
      fetch(`${Env.ORDERS_SERVICE_URL.replace(/\/$/, "")}/internal/orders/${orderId}/events`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-internal-secret": Env.INTERNAL_GATEWAY_SECRET,
        },
        body: JSON.stringify({
          messageId: `exp_${orderId}_${Date.now()}`,
          eventType: "ReservationExpired",
          payload: { reason: "reservation_ttl_elapsed" },
        }),
      }).catch(() => {});
    }
  }

  logger.info(`Expired and released ${expired.length} reservation(s)`);
  return expired.length;
};

let sweeperTimer: NodeJS.Timeout | null = null;

export const startExpirySweeper = (): void => {
  if (sweeperTimer) return;
  sweeperTimer = setInterval(() => {
    sweepExpiredReservations().catch((err) => {
      logger.warn("Expiry sweeper tick failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    });
  }, Env.SWEEPER_INTERVAL_MS);
  sweeperTimer.unref();
  logger.info(`Expiry sweeper started (every ${Env.SWEEPER_INTERVAL_MS}ms)`);
};

export const stopExpirySweeper = (): void => {
  if (sweeperTimer) {
    clearInterval(sweeperTimer);
    sweeperTimer = null;
  }
};
