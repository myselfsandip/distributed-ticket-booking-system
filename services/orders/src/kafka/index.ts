import {
  KAFKA_TOPICS,
  paymentCapturedPayloadSchema,
  paymentFailedPayloadSchema,
  paymentRefundedPayloadSchema,
  reservationExpiredPayloadSchema,
  ticketsIssuedPayloadSchema,
  type MessageEnvelope,
} from "@passflow/contracts";
import { KafkaBus, parseBrokers } from "@passflow/kafka";
import { OutboxRelay } from "@passflow/outbox";
import { Env } from "../config/env.config.js";
import { logger } from "../config/logger.js";
import { pool } from "../db/index.js";
import { handleSagaEvent } from "../services/saga.service.js";

let kafkaBus: KafkaBus | null = null;
let outboxRelay: OutboxRelay | null = null;

export const kafkaHealthStatus = (): "connected" | "disabled" | "disconnected" => {
  if (!Env.KAFKA_ENABLED) return "disabled";
  return kafkaBus?.isConnected() ? "connected" : "disconnected";
};

const handleEvent = async (_topic: string, envelope: MessageEnvelope): Promise<void> => {
  switch (envelope.type) {
    case "PaymentCaptured": {
      const payload = paymentCapturedPayloadSchema.parse(envelope.payload);
      await handleSagaEvent(
        payload.orderId,
        {
          messageId: envelope.messageId,
          eventType: "PaymentCaptured",
          payload: {
            razorpayPaymentId: payload.razorpayPaymentId ?? undefined,
          },
        },
        envelope.correlationId
      );
      break;
    }
    case "PaymentFailed": {
      const payload = paymentFailedPayloadSchema.parse(envelope.payload);
      await handleSagaEvent(
        payload.orderId,
        {
          messageId: envelope.messageId,
          eventType: "PaymentFailed",
          payload: { reason: payload.reason },
        },
        envelope.correlationId
      );
      break;
    }
    case "PaymentRefunded": {
      const payload = paymentRefundedPayloadSchema.parse(envelope.payload);
      await handleSagaEvent(
        payload.orderId,
        {
          messageId: envelope.messageId,
          eventType: "PaymentRefunded",
          payload: { reason: payload.reason },
        },
        envelope.correlationId
      );
      break;
    }
    case "ReservationExpired": {
      const payload = reservationExpiredPayloadSchema.parse(envelope.payload);
      await handleSagaEvent(
        payload.orderId,
        {
          messageId: envelope.messageId,
          eventType: "ReservationExpired",
          payload: { reason: "reservation_ttl_elapsed" },
        },
        envelope.correlationId
      );
      break;
    }
    case "TicketsIssued": {
      const payload = ticketsIssuedPayloadSchema.parse(envelope.payload);
      await handleSagaEvent(
        payload.orderId,
        {
          messageId: envelope.messageId,
          eventType: "TicketsIssued",
          payload: {},
        },
        envelope.correlationId
      );
      break;
    }
    default:
      // Informational events like EventCreated / StockReserved / StockCommitted / TicketTransferred
      break;
  }
};

export const startKafka = async (): Promise<void> => {
  if (!Env.KAFKA_ENABLED) {
    logger.info("Kafka disabled for orders (KAFKA_ENABLED=false)");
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
    groupId: "orders-saga-group",
    topics: [
      KAFKA_TOPICS.INVENTORY_EVENTS,
      KAFKA_TOPICS.PAYMENT_EVENTS,
      KAFKA_TOPICS.TICKET_EVENTS,
    ],
    onMessage: handleEvent,
  });

  outboxRelay = new OutboxRelay({
    pool,
    kafka: kafkaBus,
    serviceName: "orders",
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
