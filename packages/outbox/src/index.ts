import type { Pool } from "pg";
import { createEnvelope } from "@passflow/contracts";
import type { KafkaBus, KafkaLogger } from "@passflow/kafka";

interface OutboxRow {
  id: string;
  aggregate_id: string;
  topic: string;
  event_type: string;
  correlation_id: string | null;
  payload: Record<string, unknown>;
  created_at: Date;
}

export interface OutboxRelayOptions {
  pool: Pool;
  kafka: KafkaBus;
  serviceName: string;
  logger: KafkaLogger;
  intervalMs?: number;
  batchSize?: number;
}

/**
 * Polling Publisher for the Transactional Outbox pattern.
 * Uses FOR UPDATE SKIP LOCKED so multiple replicas of a service can run
 * outbox relays safely in parallel without double-claiming rows.
 */
export class OutboxRelay {
  private readonly pool: Pool;
  private readonly kafka: KafkaBus;
  private readonly serviceName: string;
  private readonly logger: KafkaLogger;
  private readonly intervalMs: number;
  private readonly batchSize: number;
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(options: OutboxRelayOptions) {
    this.pool = options.pool;
    this.kafka = options.kafka;
    this.serviceName = options.serviceName;
    this.logger = options.logger;
    this.intervalMs = options.intervalMs ?? 1500;
    this.batchSize = options.batchSize ?? 50;
  }

  public start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
    this.timer.unref();
    this.logger.info(`Outbox relay started for '${this.serviceName}'`, {
      intervalMs: this.intervalMs,
      batchSize: this.batchSize,
    });
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public async tick(): Promise<number> {
    if (this.ticking || !this.kafka.isConnected()) return 0;
    this.ticking = true;

    const client = await this.pool.connect();
    let published = 0;

    try {
      await client.query("BEGIN");
      const { rows } = await client.query<OutboxRow>(
        `
          SELECT id, aggregate_id, topic, event_type, correlation_id, payload, created_at
          FROM outbox
          WHERE sent_at IS NULL
          ORDER BY created_at ASC
          FOR UPDATE SKIP LOCKED
          LIMIT $1
        `,
        [this.batchSize]
      );

      if (rows.length === 0) {
        await client.query("COMMIT");
        return 0;
      }

      const sentIds: string[] = [];

      for (const row of rows) {
        const envelope = createEnvelope({
          messageId: row.id,
          correlationId: row.correlation_id ?? row.aggregate_id,
          type: row.event_type,
          occurredAt:
            row.created_at instanceof Date
              ? row.created_at.toISOString()
              : String(row.created_at),
          payload: row.payload ?? {},
        });

        try {
          await this.kafka.publish({
            topic: row.topic,
            key: row.aggregate_id,
            envelope,
          });
          sentIds.push(row.id);
          published += 1;
        } catch (err) {
          this.logger.warn(`Outbox publish failed for message '${row.id}'`, {
            topic: row.topic,
            eventType: row.event_type,
            error: err instanceof Error ? err.message : String(err),
          });
          // Stop batch on broker failure to preserve ordering per aggregate
          break;
        }
      }

      if (sentIds.length > 0) {
        await client.query(`UPDATE outbox SET sent_at = NOW() WHERE id = ANY($1::text[])`, [
          sentIds,
        ]);
      }

      await client.query("COMMIT");
      return published;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      this.logger.warn("Outbox relay tick error", {
        service: this.serviceName,
        error: err instanceof Error ? err.message : String(err),
      });
      return 0;
    } finally {
      client.release();
      this.ticking = false;
    }
  }
}
