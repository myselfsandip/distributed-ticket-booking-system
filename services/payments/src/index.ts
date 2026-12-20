import "dotenv/config";
import http from "node:http";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { createServiceMetrics } from "@passflow/observability";
import { Env } from "./config/env.config.js";
import { logger } from "./config/logger.js";
import { pool } from "./db/index.js";
import {
  correlationIdMiddleware,
  createPaymentController,
  errorHandler,
  healthController,
  razorpayWebhookController,
  refundController,
  requireInternalSecret,
} from "./controllers/payments.controller.js";
import { startKafka, stopKafka } from "./kafka/index.js";

const app = express();
const server = http.createServer(app);
const metrics = createServiceMetrics("payments");

app.use(correlationIdMiddleware);
app.use(metrics.middleware);
app.use(helmet());
app.use(cors());

// Preserve raw body for HMAC-SHA256 Razorpay signature verification
app.use(
  express.json({
    limit: "1mb",
    verify: (req, _res, buf) => {
      (req as express.Request).rawBody = Buffer.from(buf);
    },
  })
);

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
app.post("/api/v1/webhooks/razorpay", razorpayWebhookController);

// Internal endpoints for Orders Saga
app.post("/internal/payments", requireInternalSecret, createPaymentController);
app.post("/internal/refunds", requireInternalSecret, refundController);

app.use((req, res) => {
  res.status(404).json({
    message: `Route ${req.method} ${req.originalUrl} not found`,
    correlationId: req.correlationId,
  });
});

app.use(errorHandler);

server.listen(Env.PORT, () => {
  logger.info(`Payments service listening on http://localhost:${Env.PORT}`);
  void startKafka().catch((err) => {
    logger.error("Failed to start Kafka for payments service", {
      error: err instanceof Error ? err.message : String(err),
    });
  });
});

const shutdown = (signal: string) => {
  logger.info(`Received ${signal}, shutting down payments service...`);
  server.close(async () => {
    await stopKafka();
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
