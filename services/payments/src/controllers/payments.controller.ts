import crypto from "node:crypto";
import type { Request, Response, NextFunction, ErrorRequestHandler } from "express";
import { ZodError, z } from "zod";
import { asyncHandler } from "../config/asyncHandler.js";
import { Env } from "../config/env.config.js";
import { HTTPSTATUS } from "../config/http.config.js";
import { logger } from "../config/logger.js";
import { checkDatabaseHealth } from "../db/index.js";
import * as paymentsService from "../services/payments.service.js";
import { kafkaHealthStatus } from "../kafka/index.js";
import { AppError, BadRequestException, UnauthorizedException } from "../utils/app-error.js";

const createPaymentSchema = z.object({
  orderId: z.string().min(4).max(80),
  amountPaise: z.number().int().nonnegative(),
  razorpayOrderId: z.string().optional(),
  currency: z.string().default("INR"),
});

const refundSchema = z.object({
  orderId: z.string().min(4).max(80),
  reason: z.string().max(200).optional(),
  amountPaise: z.number().int().positive().optional(),
});

export const correlationIdMiddleware = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  const incoming = req.headers["x-correlation-id"];
  const correlationId =
    typeof incoming === "string" && incoming.trim().length > 0
      ? incoming.trim().slice(0, 64)
      : `req_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  req.correlationId = correlationId;
  res.setHeader("x-correlation-id", correlationId);
  next();
};

export const requireInternalSecret = (
  req: Request,
  _res: Response,
  next: NextFunction
): void => {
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
    service: "payments",
    status: dbOk ? "ok" : "degraded",
    database: dbOk ? "connected" : "disconnected",
    razorpayMode: Env.RAZORPAY_KEY_ID ? "configured" : "simulation",
    kafka: kafkaHealthStatus(),
    timestamp: new Date().toISOString(),
  });
});

export const razorpayWebhookController = asyncHandler(async (req: Request, res: Response) => {
  const rawBody = req.rawBody;
  if (!rawBody) {
    throw new BadRequestException("Raw request body unavailable for signature verification");
  }

  const signature =
    typeof req.headers["x-razorpay-signature"] === "string"
      ? req.headers["x-razorpay-signature"]
      : undefined;
  const eventId =
    typeof req.headers["x-razorpay-event-id"] === "string"
      ? req.headers["x-razorpay-event-id"]
      : undefined;

  const outcome = await paymentsService.handleRazorpayWebhook({
    rawBody,
    signature,
    eventId,
    correlationId: req.correlationId,
  });

  res.status(HTTPSTATUS.OK).json({
    received: true,
    duplicate: outcome.duplicate,
    mappedEvent: outcome.mappedEvent,
  });
});

export const createPaymentController = asyncHandler(async (req: Request, res: Response) => {
  const input = createPaymentSchema.parse(req.body);
  const payment = await paymentsService.createPaymentOrder({
    ...input,
    correlationId: req.correlationId,
  });
  res.status(HTTPSTATUS.CREATED).json({ data: payment });
});

export const refundController = asyncHandler(async (req: Request, res: Response) => {
  const input = refundSchema.parse(req.body);
  const refund = await paymentsService.refundPayment({
    ...input,
    correlationId: req.correlationId,
  });
  res.status(HTTPSTATUS.OK).json({ data: refund });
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

  logger.error("Unhandled payments error", {
    correlationId: req.correlationId,
    error: error instanceof Error ? error.message : String(error),
  });

  res.status(HTTPSTATUS.INTERNAL_SERVER_ERROR).json({
    message: "Internal server error",
    correlationId: req.correlationId,
  });
};
