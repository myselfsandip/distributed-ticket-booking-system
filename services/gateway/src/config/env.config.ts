import { getBoolEnv, getEnv } from "../utils/get-env.js";

const buildEnv = () => {
  const nodeEnv = getEnv("NODE_ENV", "development");
  const isProd = nodeEnv === "production";

  return {
    NODE_ENV: nodeEnv,
    IS_PROD: isProd,
    PORT: Number(getEnv("PORT", "4000")),
    LOG_LEVEL: getEnv("LOG_LEVEL", "info"),
    DATABASE_URL: getEnv(
      "DATABASE_URL",
      isProd ? undefined : "postgresql://postgres:postgres@localhost:5432/passflow_gateway"
    ),
    FRONTEND_ORIGIN: getEnv("FRONTEND_ORIGIN", "http://localhost:3000"),
    JWT_ACCESS_SECRET: getEnv(
      "JWT_ACCESS_SECRET",
      isProd ? undefined : "dev-only-access-secret-replace-in-production-32chars"
    ),
    JWT_REFRESH_SECRET: getEnv(
      "JWT_REFRESH_SECRET",
      isProd ? undefined : "dev-only-refresh-secret-replace-in-production-32chars"
    ),
    JWT_ACCESS_EXPIRES_IN: getEnv("JWT_ACCESS_EXPIRES_IN", "15m"),
    JWT_REFRESH_EXPIRES_IN: getEnv("JWT_REFRESH_EXPIRES_IN", "7d"),
    INTERNAL_GATEWAY_SECRET: getEnv(
      "INTERNAL_GATEWAY_SECRET",
      isProd ? undefined : "dev-only-internal-gateway-secret"
    ),
    COOKIE_SECURE: getBoolEnv("COOKIE_SECURE", isProd),
    COOKIE_SAME_SITE: getEnv("COOKIE_SAME_SITE", "lax") as "lax" | "strict" | "none",
    INVENTORY_SERVICE_URL: getEnv("INVENTORY_SERVICE_URL", "http://localhost:4001"),
    ORDERS_SERVICE_URL: getEnv("ORDERS_SERVICE_URL", "http://localhost:4002"),
    PAYMENTS_SERVICE_URL: getEnv("PAYMENTS_SERVICE_URL", "http://localhost:4003"),
    TICKETS_SERVICE_URL: getEnv("TICKETS_SERVICE_URL", "http://localhost:4004"),
  };
};

export const Env = buildEnv();
