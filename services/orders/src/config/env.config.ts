import { getBoolEnv, getEnv, getNumEnv } from "../utils/get-env.js";

const buildEnv = () => {
  const nodeEnv = getEnv("NODE_ENV", "development");
  const isProd = nodeEnv === "production";

  return {
    NODE_ENV: nodeEnv,
    IS_PROD: isProd,
    PORT: getNumEnv("PORT", 4002),
    LOG_LEVEL: getEnv("LOG_LEVEL", "info"),
    DATABASE_URL: getEnv(
      "DATABASE_URL",
      isProd ? undefined : "postgresql://postgres:postgres@localhost:5432/passflow_orders"
    ),
    REDIS_URL: getEnv("REDIS_URL", "redis://localhost:6379"),
    REDIS_ENABLED: getBoolEnv("REDIS_ENABLED", false),
    KAFKA_ENABLED: getBoolEnv("KAFKA_ENABLED", false),
    KAFKA_BROKERS: getEnv("KAFKA_BROKERS", "localhost:9092"),
    KAFKA_CLIENT_ID: getEnv("KAFKA_CLIENT_ID", "passflow-orders"),
    OUTBOX_INTERVAL_MS: getNumEnv("OUTBOX_INTERVAL_MS", 1500),
    INTERNAL_GATEWAY_SECRET: getEnv(
      "INTERNAL_GATEWAY_SECRET",
      isProd ? undefined : "dev-only-internal-gateway-secret"
    ),
    QUEUE_TOKEN_SECRET: getEnv(
      "QUEUE_TOKEN_SECRET",
      isProd ? undefined : "dev-only-queue-token-secret"
    ),
    QUEUE_TOKEN_TTL_SECONDS: getNumEnv("QUEUE_TOKEN_TTL_SECONDS", 600),
    QUEUE_ADMIT_PER_SECOND: getNumEnv("QUEUE_ADMIT_PER_SECOND", 5),
    INVENTORY_SERVICE_URL: getEnv("INVENTORY_SERVICE_URL", "http://localhost:4001"),
    PAYMENTS_SERVICE_URL: getEnv("PAYMENTS_SERVICE_URL", "http://localhost:4003"),
    TICKETS_SERVICE_URL: getEnv("TICKETS_SERVICE_URL", "http://localhost:4004"),
    RESERVATION_TTL_MINUTES: getNumEnv("RESERVATION_TTL_MINUTES", 10),
  };
};

export const Env = buildEnv();
