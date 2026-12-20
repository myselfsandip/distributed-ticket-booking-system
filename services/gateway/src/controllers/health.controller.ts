import type { Request, Response } from "express";
import { asyncHandler } from "../config/asyncHandler.js";
import { Env } from "../config/env.config.js";
import { HTTPSTATUS } from "../config/http.config.js";
import { checkDatabaseHealth } from "../db/index.js";

const probeService = async (url: string): Promise<"online" | "offline"> => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch(`${url.replace(/\/$/, "")}/health`, {
      signal: controller.signal,
    });
    return res.ok ? "online" : "offline";
  } catch {
    return "offline";
  } finally {
    clearTimeout(timeout);
  }
};

export const healthController = asyncHandler(async (_req: Request, res: Response) => {
  const dbOk = await checkDatabaseHealth();
  res.status(dbOk ? HTTPSTATUS.OK : HTTPSTATUS.SERVICE_UNAVAILABLE).json({
    service: "gateway",
    status: dbOk ? "ok" : "degraded",
    database: dbOk ? "connected" : "disconnected",
    timestamp: new Date().toISOString(),
  });
});

export const statusController = asyncHandler(async (_req: Request, res: Response) => {
  const [database, inventory, orders, payments, tickets] = await Promise.all([
    checkDatabaseHealth(),
    probeService(Env.INVENTORY_SERVICE_URL),
    probeService(Env.ORDERS_SERVICE_URL),
    probeService(Env.PAYMENTS_SERVICE_URL),
    probeService(Env.TICKETS_SERVICE_URL),
  ]);

  res.status(HTTPSTATUS.OK).json({
    data: {
      gateway: "online",
      database: database ? "online" : "offline",
      services: { inventory, orders, payments, tickets },
      timestamp: new Date().toISOString(),
    },
  });
});
