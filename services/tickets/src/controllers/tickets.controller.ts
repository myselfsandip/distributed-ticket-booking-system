import crypto from "node:crypto";
import type { Request, Response, NextFunction, ErrorRequestHandler } from "express";
import { ZodError, z } from "zod";
import { asyncHandler } from "../config/asyncHandler.js";
import { Env } from "../config/env.config.js";
import { HTTPSTATUS } from "../config/http.config.js";
import { logger } from "../config/logger.js";
import { checkDatabaseHealth } from "../db/index.js";
import * as ticketsService from "../services/tickets.service.js";
import { kafkaHealthStatus } from "../kafka/index.js";
import { AppError, ForbiddenException, UnauthorizedException } from "../utils/app-error.js";
import type { GatewayUser } from "../@types/express.d.js";

const transferSchema = z.object({
  recipientEmail: z.string().email().max(255),
});

const registerDeviceSchema = z.object({
  id: z.string().min(3).max(80),
  gateId: z.string().min(2).max(100),
  name: z.string().min(2).max(120),
  publicKey: z.string().optional(),
  clockOffsetMs: z.number().int().optional(),
});

const verifySchema = z.object({
  qrPayload: z.string().min(3),
  gateId: z.string().min(2).max(100),
  deviceId: z.string().min(2).max(80),
});

const syncSchema = z.object({
  deviceId: z.string().min(2).max(80),
  scans: z.array(
    z.object({
      ticketId: z.string().min(2),
      gateId: z.string().min(2),
      scannedAtDevice: z.string().datetime(),
    })
  ),
});

const issueSchema = z.object({
  messageId: z.string().min(4),
  orderId: z.string().min(4),
  eventId: z.string().min(4),
  eventTitle: z.string().min(1),
  eventVenue: z.string().min(1),
  eventCity: z.string().min(1),
  eventStartsAt: z.string().datetime(),
  ownerUserId: z.string().min(1),
  ownerEmail: z.string().email(),
  items: z.array(
    z.object({
      tierId: z.string().min(1),
      tierName: z.string().min(1),
      qty: z.number().int().positive(),
    })
  ),
});

const expectedSignature = (userId: string, role: string, correlationId: string): string => {
  return crypto
    .createHmac("sha256", Env.INTERNAL_GATEWAY_SECRET)
    .update(`${userId}:${role}:${correlationId}`)
    .digest("hex");
};

export const correlationIdMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  const incoming = req.headers["x-correlation-id"];
  const correlationId =
    typeof incoming === "string" && incoming.trim().length > 0
      ? incoming.trim().slice(0, 64)
      : `req_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  req.correlationId = correlationId;
  res.setHeader("x-correlation-id", correlationId);
  next();
};

export const requireGatewayUser = (req: Request, _res: Response, next: NextFunction): void => {
  const sig = req.headers["x-gateway-signature"];
  const userId = req.headers["x-user-id"];
  const role = req.headers["x-user-role"];
  const email = req.headers["x-user-email"];

  if (typeof sig === "string" && typeof userId === "string" && typeof role === "string") {
    const expected = expectedSignature(userId, role, req.correlationId ?? "");
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      req.user = {
        id: userId,
        email: typeof email === "string" ? email : "",
        role: role as GatewayUser["role"],
      };
      return next();
    }
  }
  return next(new UnauthorizedException("Authenticated gateway context required"));
};

export const requireRoles =
  (...allowed: GatewayUser["role"][]) =>
  (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) return next(new UnauthorizedException());
    if (!allowed.includes(req.user.role)) return next(new ForbiddenException());
    next();
  };

export const requireInternalSecret = (req: Request, _res: Response, next: NextFunction): void => {
  const provided = req.headers["x-internal-secret"];
  if (
    typeof provided === "string" &&
    provided.length === Env.INTERNAL_GATEWAY_SECRET.length &&
    crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(Env.INTERNAL_GATEWAY_SECRET))
  ) {
    return next();
  }
  return next(new UnauthorizedException("Valid internal service secret required"));
};

export const healthController = asyncHandler(async (_req: Request, res: Response) => {
  const dbOk = await checkDatabaseHealth();
  res.status(dbOk ? HTTPSTATUS.OK : HTTPSTATUS.SERVICE_UNAVAILABLE).json({
    service: "tickets",
    status: dbOk ? "ok" : "degraded",
    database: dbOk ? "connected" : "disconnected",
    kafka: kafkaHealthStatus(),
    timestamp: new Date().toISOString(),
  });
});

export const listTicketsController = asyncHandler(async (req: Request, res: Response) => {
  const data = await ticketsService.listUserTickets(req.user!.id);
  res.status(HTTPSTATUS.OK).json({ data });
});

export const getTicketQrController = asyncHandler(async (req: Request, res: Response) => {
  const data = await ticketsService.getTicketQr(String(req.params.id), req.user!);
  res.status(HTTPSTATUS.OK).json({ data });
});

export const transferTicketController = asyncHandler(async (req: Request, res: Response) => {
  const input = transferSchema.parse(req.body);
  const data = await ticketsService.transferTicket(
    String(req.params.id),
    req.user!,
    input.recipientEmail
  );
  res.status(HTTPSTATUS.OK).json({ message: "Ticket transferred & QR rotated", data });
});

export const registerDeviceController = asyncHandler(async (req: Request, res: Response) => {
  const input = registerDeviceSchema.parse(req.body);
  const data = await ticketsService.registerDevice(input);
  res.status(HTTPSTATUS.CREATED).json({ data });
});

export const manifestController = asyncHandler(async (req: Request, res: Response) => {
  const data = await ticketsService.getEventManifest(String(req.params.id));
  res.status(HTTPSTATUS.OK).json({ data });
});

export const verifyScanController = asyncHandler(async (req: Request, res: Response) => {
  const input = verifySchema.parse(req.body);
  const data = await ticketsService.verifyAndAdmitOnline(input);
  res.status(HTTPSTATUS.OK).json({ data });
});

export const syncScansController = asyncHandler(async (req: Request, res: Response) => {
  const input = syncSchema.parse(req.body);
  const data = await ticketsService.syncOfflineScans(input.deviceId, input.scans);
  res.status(HTTPSTATUS.OK).json({ data });
});

export const adminLiveSseController = asyncHandler(async (req: Request, res: Response) => {
  const eventId = String(req.params.id);
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const pushStats = async () => {
    const stats = await ticketsService.getLiveEventStats(eventId);
    res.write(`data: ${JSON.stringify(stats)}\n\n`);
  };

  await pushStats();
  const interval = setInterval(() => {
    pushStats().catch(() => {});
  }, 2500);

  req.on("close", () => {
    clearInterval(interval);
  });
});

export const issueTicketsController = asyncHandler(async (req: Request, res: Response) => {
  const input = issueSchema.parse(req.body);
  const data = await ticketsService.issueTicketsForOrder({
    ...input,
    correlationId: req.correlationId,
  });
  res.status(HTTPSTATUS.CREATED).json({ data });
});

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  if (error instanceof ZodError) {
    res.status(HTTPSTATUS.BAD_REQUEST).json({
      message: "Validation failed",
      correlationId: req.correlationId,
      errors: error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
    });
    return;
  }

  if (error instanceof AppError) {
    res.status(error.statusCode).json({
      message: error.message,
      errorCode: error.errorCode,
      correlationId: req.correlationId,
    });
    return;
  }

  logger.error("Unhandled tickets error", {
    correlationId: req.correlationId,
    error: error instanceof Error ? error.message : String(error),
  });

  res.status(HTTPSTATUS.INTERNAL_SERVER_ERROR).json({
    message: "Internal server error",
    correlationId: req.correlationId,
  });
};
