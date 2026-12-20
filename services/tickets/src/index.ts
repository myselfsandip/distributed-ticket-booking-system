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
  adminLiveSseController,
  correlationIdMiddleware,
  errorHandler,
  getTicketQrController,
  healthController,
  issueTicketsController,
  listTicketsController,
  manifestController,
  registerDeviceController,
  requireGatewayUser,
  requireInternalSecret,
  requireRoles,
  syncScansController,
  transferTicketController,
  verifyScanController,
} from "./controllers/tickets.controller.js";
import { startKafka, stopKafka } from "./kafka/index.js";

const app = express();
const server = http.createServer(app);
const metrics = createServiceMetrics("tickets");

app.use(correlationIdMiddleware);
app.use(metrics.middleware);
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: "2mb" }));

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

// Gateway-authenticated public API routes
app.get("/api/v1/tickets", requireGatewayUser, listTicketsController);
app.get("/api/v1/tickets/:id/qr", requireGatewayUser, getTicketQrController);
app.post("/api/v1/tickets/:id/transfer", requireGatewayUser, transferTicketController);

app.post(
  "/api/v1/scanner/devices/register",
  requireGatewayUser,
  requireRoles("gate_staff", "admin"),
  registerDeviceController
);
app.get(
  "/api/v1/scanner/events/:id/manifest",
  requireGatewayUser,
  requireRoles("gate_staff", "admin"),
  manifestController
);
app.post(
  "/api/v1/scanner/verify",
  requireGatewayUser,
  requireRoles("gate_staff", "admin"),
  verifyScanController
);
app.post(
  "/api/v1/scanner/sync",
  requireGatewayUser,
  requireRoles("gate_staff", "admin"),
  syncScansController
);

app.get(
  "/api/v1/admin/events/:id/live",
  requireGatewayUser,
  requireRoles("organizer", "admin"),
  adminLiveSseController
);

// Internal endpoints for Orders Saga
app.post("/internal/tickets/issue", requireInternalSecret, issueTicketsController);

app.use((req, res) => {
  res.status(404).json({
    message: `Route ${req.method} ${req.originalUrl} not found`,
    correlationId: req.correlationId,
  });
});

app.use(errorHandler);

server.listen(Env.PORT, () => {
  logger.info(`Tickets service listening on http://localhost:${Env.PORT}`);
  void startKafka().catch((err) => {
    logger.error("Failed to start Kafka for tickets service", {
      error: err instanceof Error ? err.message : String(err),
    });
  });
});

const shutdown = (signal: string) => {
  logger.info(`Received ${signal}, shutting down tickets service...`);
  server.close(async () => {
    await stopKafka();
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
