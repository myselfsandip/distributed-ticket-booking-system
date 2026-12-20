import "dotenv/config";
import winston from "winston";
import { KAFKA_TOPICS, type MessageEnvelope } from "@passflow/contracts";
import { KafkaBus, parseBrokers } from "@passflow/kafka";

const logger = winston.createLogger({
  level: process.env.LOG_LEVEL ?? "info",
  defaultMeta: { service: "notifications" },
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.colorize(),
    winston.format.printf(({ timestamp, level, message, ...meta }) => {
      const rest = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : "";
      return `${timestamp} ${level}: ${message}${rest}`;
    })
  ),
  transports: [new winston.transports.Console()],
});

const processedIds = new Set<string>();
const KAFKA_ENABLED = process.env.KAFKA_ENABLED === "true" || process.env.KAFKA_ENABLED === "1";
const KAFKA_BROKERS = process.env.KAFKA_BROKERS ?? "localhost:9092";
const KAFKA_CLIENT_ID = process.env.KAFKA_CLIENT_ID ?? "passflow-notifications";

const dispatchEmailStub = (to: string, subject: string, body: string, messageId: string) => {
  logger.info("📧 [STUB EMAIL DISPATCHED]", { to, subject, body, messageId });
};

const handleMessage = async (topic: string, envelope: MessageEnvelope): Promise<void> => {
  if (processedIds.has(envelope.messageId)) {
    return;
  }
  processedIds.add(envelope.messageId);
  if (processedIds.size > 10_000) {
    const oldest = processedIds.values().next().value;
    if (oldest) processedIds.delete(oldest);
  }

  const p = envelope.payload as Record<string, unknown>;
  const orderId = String(p.orderId ?? envelope.correlationId);

  switch (envelope.type) {
    case "OrderConfirmed":
      dispatchEmailStub(
        String(p.userEmail ?? "customer@passflow.dev"),
        `Booking confirmed — ${orderId}`,
        "Your tickets are confirmed and ready in your Passflow QR wallet.",
        envelope.messageId
      );
      break;
    case "TicketsIssued":
      dispatchEmailStub(
        String(p.ownerEmail ?? "customer@passflow.dev"),
        `Your signed QR ticket(s) for ${orderId}`,
        `Issued ${Array.isArray(p.ticketIds) ? p.ticketIds.length : 1} Ed25519-signed QR pass(es).`,
        envelope.messageId
      );
      break;
    case "TicketTransferred":
      dispatchEmailStub(
        String(p.recipientEmail ?? "recipient@passflow.dev"),
        `A Passflow ticket was transferred to you`,
        `Ticket ${String(p.ticketId ?? "")} is now active at version v${String(p.version ?? 1)}.`,
        envelope.messageId
      );
      break;
    case "PaymentRefunded":
      dispatchEmailStub(
        String(p.userEmail ?? "customer@passflow.dev"),
        `Refund processed for ${orderId}`,
        `Your refund (${String(p.razorpayRefundId ?? "pending")}) has been initiated.`,
        envelope.messageId
      );
      break;
    default:
      logger.info(`Observed ${topic}/${envelope.type}`, {
        messageId: envelope.messageId,
        correlationId: envelope.correlationId,
      });
  }
};

async function start() {
  if (!KAFKA_ENABLED) {
    logger.info("Notification worker idle (set KAFKA_ENABLED=true to consume Kafka topics)");
    return;
  }

  const bus = new KafkaBus({
    clientId: KAFKA_CLIENT_ID,
    brokers: parseBrokers(KAFKA_BROKERS),
    logger,
  });

  await bus.ensureTopics();
  await bus.connectProducer();
  await bus.subscribe({
    groupId: "notifications-worker-group",
    topics: [
      KAFKA_TOPICS.ORDER_EVENTS,
      KAFKA_TOPICS.TICKET_EVENTS,
      KAFKA_TOPICS.PAYMENT_EVENTS,
    ],
    onMessage: handleMessage,
  });

  const shutdown = async () => {
    logger.info("Shutting down notification worker...");
    await bus.disconnect();
    process.exit(0);
  };

  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

start().catch((err) => {
  logger.error("Notification worker failed to start", {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
