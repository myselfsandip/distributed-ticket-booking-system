import { Router } from "express";
import {
  adminSagasController,
  createOrderController,
  getOrderController,
  listOrdersController,
  sagaEventController,
  simulatePaymentController,
} from "../controllers/orders.controller.js";
import {
  joinQueueController,
  queueStatusSseController,
} from "../controllers/queue.controller.js";
import {
  requireGatewayUser,
  requireInternalSecret,
  requireRoles,
} from "../middlewares/gatewayAuth.middleware.js";

export const publicRoutes = Router();
publicRoutes.use(requireGatewayUser);
publicRoutes.post("/queue/join", joinQueueController);
publicRoutes.get("/queue/status", queueStatusSseController);
publicRoutes.post("/orders", createOrderController);
publicRoutes.get("/orders", listOrdersController);
publicRoutes.get("/orders/:id", getOrderController);
publicRoutes.post("/orders/:id/simulate-payment", simulatePaymentController);
publicRoutes.get("/admin/sagas", requireRoles("organizer", "admin"), adminSagasController);

export const internalRoutes = Router();
internalRoutes.use(requireInternalSecret);
internalRoutes.post("/orders/:id/events", sagaEventController);
