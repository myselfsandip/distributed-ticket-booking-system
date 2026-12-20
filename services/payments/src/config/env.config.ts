import { getBoolEnv, getEnv, getNumEnv } from "../utils/get-env.js";

const buildEnv = () => {
  const nodeEnv = getEnv("NODE_ENV", "development");
  const isProd = nodeEnv === "production";

  return {
    NODE_ENV: nodeEnv,
    IS_PROD: isProd,
    PORT: getNumEnv("PORT", 4003),
    LOG_LEVEL: getEnv("LOG_LEVEL", "info"),
    DATABASE_URL: getEnv(
      "DATABASE_URL",
      isProd ? undefined : "postgresql://postgres:postgres@localhost:5432/passflow_payments"
    ),
    INTERNAL_GATEWAY_SECRET: getEnv(
      "INTERNAL_GATEWAY_SECRET",
      isProd ? undefined : "dev-only-internal-gateway-secret"
    ),
    RAZORPAY_KEY_ID: getEnv("RAZORPAY_KEY_ID", ""),
    RAZORPAY_KEY_SECRET: getEnv("RAZORPAY_KEY_SECRET", ""),
    RAZORPAY_WEBHOOK_SECRET: getEnv(
      "RAZORPAY_WEBHOOK_SECRET",
      isProd ? undefined : "dev-razorpay-webhook-secret"
    ),
    KAFKA_ENABLED: getBoolEnv("KAFKA_ENABLED", false),
    KAFKA_BROKERS: getEnv("KAFKA_BROKERS", "localhost:9092"),
    KAFKA_CLIENT_ID: getEnv("KAFKA_CLIENT_ID", "passflow-payments"),
    OUTBOX_INTERVAL_MS: getNumEnv("OUTBOX_INTERVAL_MS", 1500),
    ORDERS_SERVICE_URL: getEnv("ORDERS_SERVICE_URL", "http://localhost:4002"),
  };
};

export const Env = buildEnv();
