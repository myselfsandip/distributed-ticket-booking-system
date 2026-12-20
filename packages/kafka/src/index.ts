import {
  Kafka,
  logLevel,
  type Consumer,
  type Producer,
  type KafkaMessage,
} from "kafkajs";
import {
  ALL_KAFKA_TOPICS,
  dlqTopicFor,
  messageEnvelopeSchema,
  type MessageEnvelope,
} from "@passflow/contracts";

export interface KafkaLogger {
  info: (msg: string, meta?: Record<string, unknown>) => void;
  warn: (msg: string, meta?: Record<string, unknown>) => void;
  error: (msg: string, meta?: Record<string, unknown>) => void;
}

export interface KafkaBusOptions {
  clientId: string;
  brokers: string[];
  logger?: KafkaLogger;
}

const defaultLogger: KafkaLogger = {
  info: (msg, meta) => console.log(`[kafka] ${msg}`, meta ?? ""),
  warn: (msg, meta) => console.warn(`[kafka] ${msg}`, meta ?? ""),
  error: (msg, meta) => console.error(`[kafka] ${msg}`, meta ?? ""),
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const backoffWithJitter = (attempt: number, baseMs = 250): number => {
  const exp = Math.min(8_000, baseMs * 2 ** (attempt - 1));
  const jitter = Math.floor(Math.random() * 150);
  return exp + jitter;
};

export const parseBrokers = (raw: string): string[] =>
  raw
    .split(",")
    .map((b) => b.trim())
    .filter(Boolean);

export class KafkaBus {
  private readonly kafka: Kafka;
  private readonly logger: KafkaLogger;
  private producer: Producer | null = null;
  private consumers: Consumer[] = [];
  private connected = false;

  constructor(options: KafkaBusOptions) {
    this.logger = options.logger ?? defaultLogger;
    this.kafka = new Kafka({
      clientId: options.clientId,
      brokers: options.brokers,
      logLevel: logLevel.ERROR,
      retry: {
        initialRetryTime: 300,
        retries: 6,
      },
    });
  }

  public isConnected(): boolean {
    return this.connected;
  }

  public async ensureTopics(topics: string[] = ALL_KAFKA_TOPICS): Promise<void> {
    const admin = this.kafka.admin();
    try {
      await admin.connect();
      const existing = new Set(await admin.listTopics());
      const toCreate: Array<{ topic: string; numPartitions: number; replicationFactor: number }> = [];

      for (const topic of topics) {
        if (!existing.has(topic)) {
          toCreate.push({ topic, numPartitions: 3, replicationFactor: 1 });
        }
        const dlq = dlqTopicFor(topic);
        if (!existing.has(dlq)) {
          toCreate.push({ topic: dlq, numPartitions: 1, replicationFactor: 1 });
        }
      }

      if (toCreate.length > 0) {
        await admin.createTopics({ topics: toCreate, waitForLeaders: true });
        this.logger.info(`Created ${toCreate.length} Kafka topic(s)`, {
          topics: toCreate.map((t) => t.topic),
        });
      }
    } finally {
      await admin.disconnect().catch(() => {});
    }
  }

  public async connectProducer(): Promise<void> {
    if (this.producer && this.connected) return;
    this.producer = this.kafka.producer({
      allowAutoTopicCreation: true,
      idempotent: true,
    });
    await this.producer.connect();
    this.connected = true;
    this.logger.info("Kafka producer connected");
  }

  public async publish(params: {
    topic: string;
    key: string;
    envelope: MessageEnvelope;
    headers?: Record<string, string>;
  }): Promise<void> {
    if (!this.producer || !this.connected) {
      throw new Error("Kafka producer is not connected");
    }

    await this.producer.send({
      topic: params.topic,
      messages: [
        {
          key: params.key,
          value: JSON.stringify(params.envelope),
          headers: {
            "x-message-id": params.envelope.messageId,
            "x-correlation-id": params.envelope.correlationId,
            "x-event-type": params.envelope.type,
            ...(params.headers ?? {}),
          },
        },
      ],
    });
  }

  private async sendToDlq(params: {
    sourceTopic: string;
    message: KafkaMessage;
    attempts: number;
    error: unknown;
  }): Promise<void> {
    if (!this.producer || !this.connected) return;
    const dlqTopic = dlqTopicFor(params.sourceTopic);
    const reason = params.error instanceof Error ? params.error.message : String(params.error);

    await this.producer.send({
      topic: dlqTopic,
      messages: [
        {
          key: params.message.key ?? undefined,
          value: params.message.value ?? Buffer.from("{}"),
          headers: {
            "x-dlq-source-topic": params.sourceTopic,
            "x-dlq-reason": reason.slice(0, 500),
            "x-dlq-attempts": String(params.attempts),
            "x-dlq-failed-at": new Date().toISOString(),
          },
        },
      ],
    });

    this.logger.warn(`Moved message to DLQ '${dlqTopic}'`, {
      sourceTopic: params.sourceTopic,
      attempts: params.attempts,
      reason,
    });
  }

  public async subscribe(params: {
    groupId: string;
    topics: string[];
    maxRetries?: number;
    onMessage: (topic: string, envelope: MessageEnvelope) => Promise<void>;
  }): Promise<void> {
    const maxRetries = params.maxRetries ?? 3;
    const consumer = this.kafka.consumer({ groupId: params.groupId });
    await consumer.connect();

    for (const topic of params.topics) {
      await consumer.subscribe({ topic, fromBeginning: false });
    }

    await consumer.run({
      eachMessage: async ({ topic, message }) => {
        if (!message.value) return;

        let envelope: MessageEnvelope;
        try {
          const parsed = JSON.parse(message.value.toString("utf8"));
          envelope = messageEnvelopeSchema.parse(parsed) as MessageEnvelope;
        } catch (parseErr) {
          await this.sendToDlq({
            sourceTopic: topic,
            message,
            attempts: 1,
            error: parseErr,
          });
          return;
        }

        let lastErr: unknown = null;
        for (let attempt = 1; attempt <= maxRetries; attempt++) {
          try {
            await params.onMessage(topic, envelope);
            return;
          } catch (err) {
            lastErr = err;
            this.logger.warn(`Kafka handler failed (attempt ${attempt}/${maxRetries})`, {
              topic,
              type: envelope.type,
              messageId: envelope.messageId,
              correlationId: envelope.correlationId,
              error: err instanceof Error ? err.message : String(err),
            });
            if (attempt < maxRetries) {
              await sleep(backoffWithJitter(attempt));
            }
          }
        }

        await this.sendToDlq({
          sourceTopic: topic,
          message,
          attempts: maxRetries,
          error: lastErr,
        });
      },
    });

    this.consumers.push(consumer);
    this.logger.info(`Kafka consumer '${params.groupId}' subscribed`, {
      topics: params.topics,
    });
  }

  public async disconnect(): Promise<void> {
    this.connected = false;
    for (const consumer of this.consumers) {
      await consumer.disconnect().catch(() => {});
    }
    this.consumers = [];
    if (this.producer) {
      await this.producer.disconnect().catch(() => {});
      this.producer = null;
    }
  }
}
