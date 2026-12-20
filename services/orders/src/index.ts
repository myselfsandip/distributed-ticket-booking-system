import "dotenv/config";
import http from "node:http";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { createServiceMetrics } from "@passflow/observability";
import { Env } from "./config/env.config.js";
import { logger } from "./config/logger.js";
import { pool } from "./db/index.js";
import { closeRedis, initRedis } from "./utils/waitingRoom.js";
import { correlationIdMiddleware } from "./middlewares/correlationId.middleware.js";
import { errorHandler } from "./middlewares/errorHandler.middleware.js";
import { healthController } from "./controllers/health.controller.js";
import { internalRoutes, publicRoutes } from "./routes/orders.routes.js";
import { startKafka, stopKafka } from "./kafka/index.js";

const app = express();
const server = http.createServer(app);
const metrics = createServiceMetrics("orders");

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

server.listen(Env.PORT, () => {
  logger.info(`Orders saga service listening on http://localhost:${Env.PORT}`);
  void startKafka().catch((err) => {
    logger.error("Failed to start Kafka for orders service", {
      error: err instanceof Error ? err.message : String(err),
    });
  });
});

const shutdown = (signal: string) => {
  logger.info(`Received ${signal}, shutting down orders service...`);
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
