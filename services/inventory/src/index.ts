import "dotenv/config";
import http from "node:http";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { createServiceMetrics } from "@passflow/observability";
import { Env } from "./config/env.config.js";
import { logger } from "./config/logger.js";
import { pool } from "./db/index.js";
import { closeRedis, initRedis } from "./utils/redis.js";
import { correlationIdMiddleware } from "./middlewares/correlationId.middleware.js";
import { errorHandler } from "./middlewares/errorHandler.middleware.js";
import { healthController } from "./controllers/health.controller.js";
import { internalRoutes, publicRoutes } from "./routes/inventory.routes.js";
import { startExpirySweeper, stopExpirySweeper } from "./jobs/expirySweeper.js";
import { reconcileRedisFromPostgres } from "./services/inventory.service.js";
import { startKafka, stopKafka } from "./kafka/index.js";

const app = express();
const server = http.createServer(app);
const metrics = createServiceMetrics("inventory");

app.use(correlationIdMiddleware);
app.use(metrics.middleware);
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: "1mb" }));

app.use((req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    if (req.path === "/health") return;
    logger.info(`${req.method} ${req.originalUrl} ${res.statusCode}`, {
      correlationId: req.correlationId,
      durationMs: Date.now() - start,
    });
  });
  next();
});

app.get("/health", healthController);
app.get("/metrics", metrics.handler);
app.use("/api/v1", publicRoutes);
app.use("/internal", internalRoutes);

app.use((req, res) => {
  res.status(404).json({
    message: `Route ${req.method} ${req.originalUrl} not found`,
    correlationId: req.correlationId,
  });
});

app.use(errorHandler);

initRedis();

let reconcileTimer: NodeJS.Timeout | null = null;

server.listen(Env.PORT, () => {
  logger.info(`Inventory service listening on http://localhost:${Env.PORT}`);
  startExpirySweeper();
  void startKafka().catch((err) => {
    logger.error("Failed to start Kafka for inventory service", {
      error: err instanceof Error ? err.message : String(err),
    });
  });

  if (Env.REDIS_ENABLED) {
    reconcileRedisFromPostgres().catch(() => {});
    reconcileTimer = setInterval(() => {
      reconcileRedisFromPostgres().catch(() => {});
    }, Env.RECONCILE_INTERVAL_MS);
    reconcileTimer.unref();
  }
});

const shutdown = (signal: string) => {
  logger.info(`Received ${signal}, shutting down inventory service...`);
  stopExpirySweeper();
  if (reconcileTimer) clearInterval(reconcileTimer);
  server.close(async () => {
    await stopKafka();
    await closeRedis();
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
