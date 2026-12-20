import type { Request, Response } from "express";
import { asyncHandler } from "../config/asyncHandler.js";
import { HTTPSTATUS } from "../config/http.config.js";
import { checkDatabaseHealth } from "../db/index.js";
import { redisHealthStatus } from "../utils/redis.js";
import { kafkaHealthStatus } from "../kafka/index.js";

export const healthController = asyncHandler(async (_req: Request, res: Response) => {
  const dbOk = await checkDatabaseHealth();
  res.status(dbOk ? HTTPSTATUS.OK : HTTPSTATUS.SERVICE_UNAVAILABLE).json({
    service: "inventory",
    status: dbOk ? "ok" : "degraded",
    database: dbOk ? "connected" : "disconnected",
    redis: redisHealthStatus(),
    kafka: kafkaHealthStatus(),
    timestamp: new Date().toISOString(),
  });
});
