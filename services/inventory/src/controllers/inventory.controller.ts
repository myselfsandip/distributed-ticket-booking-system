import type { Request, Response } from "express";
import { asyncHandler } from "../config/asyncHandler.js";
import { HTTPSTATUS } from "../config/http.config.js";
import * as inventoryService from "../services/inventory.service.js";
import {
  createEventSchema,
  reserveStockSchema,
  transitionReservationSchema,
  updateEventSchema,
} from "../validators/inventory.validator.js";

export const listEventsController = asyncHandler(async (req: Request, res: Response) => {
  const events = await inventoryService.listEvents({
    category: typeof req.query.category === "string" ? req.query.category : undefined,
    city: typeof req.query.city === "string" ? req.query.city : undefined,
    search: typeof req.query.q === "string" ? req.query.q : undefined,
  });

  res.setHeader("Cache-Control", "public, max-age=5, stale-while-revalidate=15");
  res.status(HTTPSTATUS.OK).json({ data: events });
});

export const getEventController = asyncHandler(async (req: Request, res: Response) => {
  const event = await inventoryService.getEventById(String(req.params.id));
  res.setHeader("Cache-Control", "public, max-age=3, stale-while-revalidate=10");
  res.status(HTTPSTATUS.OK).json({ data: event });
});

export const createEventController = asyncHandler(async (req: Request, res: Response) => {
  const input = createEventSchema.parse(req.body);
  const event = await inventoryService.createEvent(input, {
    id: req.user?.id ?? "usr_system",
    name: req.user?.email?.split("@")[0],
  });
  res.status(HTTPSTATUS.CREATED).json({
    message: "Event created",
    data: event,
  });
});

export const updateEventController = asyncHandler(async (req: Request, res: Response) => {
  const input = updateEventSchema.parse(req.body);
  const event = await inventoryService.updateEvent(String(req.params.id), input);
  res.status(HTTPSTATUS.OK).json({
    message: "Event updated",
    data: event,
  });
});

export const reserveStockController = asyncHandler(async (req: Request, res: Response) => {
  const input = reserveStockSchema.parse(req.body);
  const result = await inventoryService.reserveStock(input, req.correlationId);
  res.status(HTTPSTATUS.CREATED).json({
    message: result.duplicate ? "Reservation already processed" : "Stock reserved",
    data: result,
  });
});

export const commitReservationController = asyncHandler(async (req: Request, res: Response) => {
  const body = transitionReservationSchema.parse(req.body ?? {});
  const result = await inventoryService.commitReservation(String(req.params.orderId), {
    messageId: body.messageId,
    correlationId: req.correlationId,
  });
  res.status(HTTPSTATUS.OK).json({
    message: "Reservation committed",
    data: result,
  });
});

export const releaseReservationController = asyncHandler(async (req: Request, res: Response) => {
  const body = transitionReservationSchema.parse(req.body ?? {});
  const result = await inventoryService.releaseReservation(String(req.params.orderId), {
    messageId: body.messageId,
    reason: body.reason,
    correlationId: req.correlationId,
  });
  res.status(HTTPSTATUS.OK).json({
    message: "Reservation released",
    data: result,
  });
});

export const reconcileController = asyncHandler(async (_req: Request, res: Response) => {
  const count = await inventoryService.reconcileRedisFromPostgres();
  res.status(HTTPSTATUS.OK).json({
    message: "Redis stock counters reconciled from Postgres",
    data: { reconciledTiers: count },
  });
});
