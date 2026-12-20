import {
  KAFKA_TOPICS,
  commitStockPayloadSchema,
  releaseStockPayloadSchema,
  reserveStockPayloadSchema,
  type MessageEnvelope,
} from "@passflow/contracts";
import { KafkaBus, parseBrokers } from "@passflow/kafka";
import { OutboxRelay } from "@passflow/outbox";
import { Env } from "../config/env.config.js";
import { logger } from "../config/logger.js";
import { pool } from "../db/index.js";
import {
  commitReservation,
  releaseReservation,
  reserveStock,
} from "../services/inventory.service.js";

let kafkaBus: KafkaBus | null = null;
let outboxRelay: OutboxRelay | null = null;

export const kafkaHealthStatus = (): "connected" | "disabled" | "disconnected" => {
  if (!Env.KAFKA_ENABLED) return "disabled";
  return kafkaBus?.isConnected() ? "connected" : "disconnected";
};

const handleCommand = async (_topic: string, envelope: MessageEnvelope): Promise<void> => {
  switch (envelope.type) {
    case "ReserveStock": {
      const payload = reserveStockPayloadSchema.parse(envelope.payload);
      await reserveStock(
        {
          orderId: payload.orderId,
          eventId: payload.eventId,
          items: payload.items,
          ttlMinutes: payload.ttlMinutes,
          messageId: envelope.messageId,
        },
        envelope.correlationId
      );
      break;
    }
    case "CommitStock": {
      const payload = commitStockPayloadSchema.parse(envelope.payload);
      await commitReservation(payload.orderId, {
        messageId: envelope.messageId,
        correlationId: envelope.correlationId,
      });
      break;
    }
    case "ReleaseStock": {
      const payload = releaseStockPayloadSchema.parse(envelope.payload);
      await releaseReservation(payload.orderId, {
        messageId: envelope.messageId,
        reason: payload.reason,
        correlationId: envelope.correlationId,
      });
      break;
    }
    default:
      logger.warn("Ignoring unknown inventory command type", {
        type: envelope.type,
        messageId: envelope.messageId,
      });
  }
};

export const startKafka = async (): Promise<void> => {
  if (!Env.KAFKA_ENABLED) {
    logger.info("Kafka disabled for inventory (KAFKA_ENABLED=false)");
    return;
  }

  kafkaBus = new KafkaBus({
    clientId: Env.KAFKA_CLIENT_ID,
    brokers: parseBrokers(Env.KAFKA_BROKERS),
    logger,
  });

  await kafkaBus.ensureTopics();
  await kafkaBus.connectProducer();
  await kafkaBus.subscribe({
    groupId: "inventory-service-group",
    topics: [KAFKA_TOPICS.INVENTORY_COMMANDS],
    onMessage: handleCommand,
  });

  outboxRelay = new OutboxRelay({
    pool,
    kafka: kafkaBus,
    serviceName: "inventory",
    logger,
    intervalMs: Env.OUTBOX_INTERVAL_MS,
  });
  outboxRelay.start();
};

export const stopKafka = async (): Promise<void> => {
  outboxRelay?.stop();
  outboxRelay = null;
  if (kafkaBus) {
    await kafkaBus.disconnect();
    kafkaBus = null;
  }
};
