import "dotenv/config";
import http from "node:http";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { createServiceMetrics } from "@passflow/observability";
import { Env } from "./config/env.config.js";
import { logger } from "./config/logger.js";
import { pool } from "./db/index.js";
import { correlationIdMiddleware } from "./middlewares/correlationId.middleware.js";
import { globalLimiter } from "./middlewares/rateLimiter.middleware.js";
import { errorHandler } from "./middlewares/errorHandler.middleware.js";
import { healthController } from "./controllers/health.controller.js";
import routes from "./routes/index.js";

const app = express();
const server = http.createServer(app);
const metrics = createServiceMetrics("gateway");

app.set("trust proxy", 1);

app.use(correlationIdMiddleware);
app.use(metrics.middleware);
app.use(helmet());
app.use(
  cors({
    origin: Env.FRONTEND_ORIGIN.split(",").map((origin) => origin.trim()),
    credentials: true,
    exposedHeaders: ["x-correlation-id", "Retry-After"],
  })
);
app.use(cookieParser());

// Preserve raw body for Razorpay HMAC-SHA256 webhook verification
app.use(
  express.json({
    limit: "2mb",
    verify: (req, _res, buf) => {
      if ((req as express.Request).originalUrl.includes("/webhooks/razorpay")) {
        (req as express.Request).rawBody = Buffer.from(buf);
      }
    },
  })
);
app.use(express.urlencoded({ extended: true }));

app.use(globalLimiter);

// Request completion log
app.use((req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    if (req.path === "/health") return;
    logger.info(`${req.method} ${req.originalUrl} ${res.statusCode}`, {
      correlationId: req.correlationId,
      durationMs: Date.now() - start,
      userId: req.user?.id,
    });
  });
  next();
});

app.get("/health", healthController);
app.get("/metrics", metrics.handler);
app.use("/api/v1", routes);

app.use((req, res) => {
  res.status(404).json({
    message: `Route ${req.method} ${req.originalUrl} not found`,
    correlationId: req.correlationId,
  });
});

app.use(errorHandler);

server.listen(Env.PORT, () => {
  logger.info(`Gateway listening on http://localhost:${Env.PORT}`);
});

const shutdown = (signal: string) => {
  logger.info(`Received ${signal}, shutting down gracefully...`);
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
