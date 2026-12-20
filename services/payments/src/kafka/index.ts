import {
  KAFKA_TOPICS,
  createPaymentOrderPayloadSchema,
  refundPaymentPayloadSchema,
  type MessageEnvelope,
} from "@passflow/contracts";
import { KafkaBus, parseBrokers } from "@passflow/kafka";
import { OutboxRelay } from "@passflow/outbox";
import { Env } from "../config/env.config.js";
import { logger } from "../config/logger.js";
import { pool } from "../db/index.js";
import { createPaymentOrder, refundPayment } from "../services/payments.service.js";

let kafkaBus: KafkaBus | null = null;
let outboxRelay: OutboxRelay | null = null;

export const kafkaHealthStatus = (): "connected" | "disabled" | "disconnected" => {
  if (!Env.KAFKA_ENABLED) return "disabled";
  return kafkaBus?.isConnected() ? "connected" : "disconnected";
};

const handleCommand = async (_topic: string, envelope: MessageEnvelope): Promise<void> => {
  switch (envelope.type) {
    case "CreatePaymentOrder": {
      const payload = createPaymentOrderPayloadSchema.parse(envelope.payload);
      await createPaymentOrder({
        orderId: payload.orderId,
        amountPaise: payload.amountPaise,
        razorpayOrderId: payload.razorpayOrderId,
        currency: payload.currency,
        correlationId: envelope.correlationId,
      });
      break;
    }
    case "RefundPayment": {
      const payload = refundPaymentPayloadSchema.parse(envelope.payload);
      await refundPayment({
        orderId: payload.orderId,
        amountPaise: payload.amountPaise,
        reason: payload.reason,
        correlationId: envelope.correlationId,
      });
      break;
    }
    default:
      logger.warn("Ignoring unknown payment command type", {
        type: envelope.type,
        messageId: envelope.messageId,
      });
  }
};

export const startKafka = async (): Promise<void> => {
  if (!Env.KAFKA_ENABLED) {
    logger.info("Kafka disabled for payments (KAFKA_ENABLED=false)");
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
    groupId: "payments-service-group",
    topics: [KAFKA_TOPICS.PAYMENT_COMMANDS],
    onMessage: handleCommand,
  });

  outboxRelay = new OutboxRelay({
    pool,
    kafka: kafkaBus,
    serviceName: "payments",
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
