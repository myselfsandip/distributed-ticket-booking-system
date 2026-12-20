import { getBoolEnv, getEnv, getNumEnv } from "../utils/get-env.js";

const buildEnv = () => {
  const nodeEnv = getEnv("NODE_ENV", "development");
  const isProd = nodeEnv === "production";

  return {
    NODE_ENV: nodeEnv,
    IS_PROD: isProd,
    PORT: getNumEnv("PORT", 4001),
    LOG_LEVEL: getEnv("LOG_LEVEL", "info"),
    DATABASE_URL: getEnv(
      "DATABASE_URL",
      isProd ? undefined : "postgresql://postgres:postgres@localhost:5432/passflow_inventory"
    ),
    REDIS_URL: getEnv("REDIS_URL", "redis://localhost:6379"),
    REDIS_ENABLED: getBoolEnv("REDIS_ENABLED", false),
    KAFKA_ENABLED: getBoolEnv("KAFKA_ENABLED", false),
    KAFKA_BROKERS: getEnv("KAFKA_BROKERS", "localhost:9092"),
    KAFKA_CLIENT_ID: getEnv("KAFKA_CLIENT_ID", "passflow-inventory"),
    OUTBOX_INTERVAL_MS: getNumEnv("OUTBOX_INTERVAL_MS", 1500),
    INTERNAL_GATEWAY_SECRET: getEnv(
      "INTERNAL_GATEWAY_SECRET",
      isProd ? undefined : "dev-only-internal-gateway-secret"
    ),
    RESERVATION_TTL_MINUTES: getNumEnv("RESERVATION_TTL_MINUTES", 10),
    SWEEPER_INTERVAL_MS: getNumEnv("SWEEPER_INTERVAL_MS", 15_000),
    SWEEPER_BATCH_SIZE: getNumEnv("SWEEPER_BATCH_SIZE", 50),
    RECONCILE_INTERVAL_MS: getNumEnv("RECONCILE_INTERVAL_MS", 300_000),
    ORDERS_SERVICE_URL: getEnv("ORDERS_SERVICE_URL", "http://localhost:4002"),
  };
};

export const Env = buildEnv();
