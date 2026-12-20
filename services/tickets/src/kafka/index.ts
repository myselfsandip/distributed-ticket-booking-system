import {
  KAFKA_TOPICS,
  issueTicketsPayloadSchema,
  type MessageEnvelope,
} from "@passflow/contracts";
import { KafkaBus, parseBrokers } from "@passflow/kafka";
import { OutboxRelay } from "@passflow/outbox";
import { Env } from "../config/env.config.js";
import { logger } from "../config/logger.js";
import { pool } from "../db/index.js";
import { issueTicketsForOrder } from "../services/tickets.service.js";

let kafkaBus: KafkaBus | null = null;
let outboxRelay: OutboxRelay | null = null;

export const kafkaHealthStatus = (): "connected" | "disabled" | "disconnected" => {
  if (!Env.KAFKA_ENABLED) return "disabled";
  return kafkaBus?.isConnected() ? "connected" : "disconnected";
};

const handleCommand = async (_topic: string, envelope: MessageEnvelope): Promise<void> => {
  switch (envelope.type) {
    case "IssueTickets": {
      const payload = issueTicketsPayloadSchema.parse(envelope.payload);
      await issueTicketsForOrder({
        messageId: envelope.messageId,
        orderId: payload.orderId,
        eventId: payload.eventId,
        eventTitle: payload.eventTitle,
        eventVenue: payload.eventVenue,
        eventCity: payload.eventCity,
        eventStartsAt: payload.eventStartsAt,
        ownerUserId: payload.ownerUserId,
        ownerEmail: payload.ownerEmail,
        items: payload.items,
        correlationId: envelope.correlationId,
      });
      break;
    }
    default:
      logger.warn("Ignoring unknown ticket command type", {
        type: envelope.type,
        messageId: envelope.messageId,
      });
  }
};

export const startKafka = async (): Promise<void> => {
  if (!Env.KAFKA_ENABLED) {
    logger.info("Kafka disabled for tickets (KAFKA_ENABLED=false)");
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
    groupId: "tickets-service-group",
    topics: [KAFKA_TOPICS.TICKET_COMMANDS],
    onMessage: handleCommand,
  });

  outboxRelay = new OutboxRelay({
    pool,
    kafka: kafkaBus,
    serviceName: "tickets",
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
