import type { Request, Response } from "express";
import { asyncHandler } from "../config/asyncHandler.js";
import { HTTPSTATUS } from "../config/http.config.js";
import * as sagaService from "../services/saga.service.js";
import { BadRequestException } from "../utils/app-error.js";
import { ErrorCodeEnum } from "../utils/error-code.enum.js";
import { createOrderSchema, sagaEventSchema } from "../validators/orders.validator.js";

export const createOrderController = asyncHandler(async (req: Request, res: Response) => {
  const idempotencyKey = req.headers["idempotency-key"];
  if (typeof idempotencyKey !== "string" || idempotencyKey.trim().length < 8) {
    throw new BadRequestException(
      "A valid Idempotency-Key header (min 8 chars) is required",
      ErrorCodeEnum.IDEMPOTENCY_KEY_REQUIRED
    );
  }

  const input = createOrderSchema.parse(req.body);
  const queueToken =
    typeof req.headers["x-queue-token"] === "string"
      ? req.headers["x-queue-token"]
      : undefined;

  const result = await sagaService.createOrder({
    userId: req.user!.id,
    userEmail: req.user!.email || "customer@passflow.dev",
    idempotencyKey: idempotencyKey.trim(),
    queueToken,
    input,
    correlationId: req.correlationId,
  });

  if (result.replayed) {
    res.setHeader("x-idempotent-replay", "true");
  }
  res.status(result.statusCode).json(result.body);
});

export const listOrdersController = asyncHandler(async (req: Request, res: Response) => {
  const data = await sagaService.listUserOrders(req.user!.id);
  res.status(HTTPSTATUS.OK).json({ data });
});

export const getOrderController = asyncHandler(async (req: Request, res: Response) => {
  const data = await sagaService.getOrderById(String(req.params.id), {
    id: req.user!.id,
    role: req.user!.role,
  });
  res.status(HTTPSTATUS.OK).json({ data });
});

export const adminSagasController = asyncHandler(async (req: Request, res: Response) => {
  const limit = typeof req.query.limit === "string" ? Number(req.query.limit) : 50;
  const data = await sagaService.listAdminSagas(Number.isFinite(limit) ? limit : 50);
  res.status(HTTPSTATUS.OK).json({ data });
});

export const simulatePaymentController = asyncHandler(async (req: Request, res: Response) => {
  if (process.env.NODE_ENV === "production") {
    res.status(HTTPSTATUS.FORBIDDEN).json({ message: "Payment simulation disabled in production" });
    return;
  }
  const orderId = String(req.params.id);
  const existing = await sagaService.getOrderById(orderId, {
    id: req.user!.id,
    role: req.user!.role,
  });

  const outcome = String(req.body?.outcome ?? "SUCCESS");
  let eventType: "PaymentCaptured" | "PaymentFailed" | "ReservationExpired" = "PaymentCaptured";
  let payload: Record<string, unknown> = {};

  if (outcome === "SUCCESS") {
    eventType = "PaymentCaptured";
    payload = { razorpayPaymentId: `pay_sim_${Date.now()}` };
  } else if (outcome === "FAIL") {
    eventType = "PaymentFailed";
    payload = { reason: "simulated_payment_failed" };
  } else if (outcome === "EXPIRE") {
    eventType = "ReservationExpired";
    payload = { reason: "simulated_hold_expired" };
  } else if (outcome === "REFUND_RACE") {
    // First expire the reservation, then send late PaymentCaptured to trigger auto-refund compensation
    await sagaService.handleSagaEvent(
      existing.id,
      {
        messageId: `sim_exp_${existing.id}_${Date.now()}`,
        eventType: "ReservationExpired",
        payload: { reason: "simulated_hold_expired_before_webhook" },
      },
      req.correlationId
    );
    eventType = "PaymentCaptured";
    payload = { razorpayPaymentId: `pay_late_${Date.now()}` };
  }

  const result = await sagaService.handleSagaEvent(
    existing.id,
    {
      messageId: `sim_${outcome}_${existing.id}_${Date.now()}`,
      eventType,
      payload,
    },
    req.correlationId
  );

  res.status(HTTPSTATUS.OK).json({
    message: `Simulated ${outcome}`,
    data: result.order,
  });
});

export const sagaEventController = asyncHandler(async (req: Request, res: Response) => {
  const input = sagaEventSchema.parse(req.body);
  const result = await sagaService.handleSagaEvent(
    String(req.params.id),
    input,
    req.correlationId
  );
  res.status(HTTPSTATUS.OK).json({
    message: result.duplicate ? "Event already processed (inbox hit)" : "Saga updated",
    duplicate: result.duplicate,
    data: result.order,
  });
});
