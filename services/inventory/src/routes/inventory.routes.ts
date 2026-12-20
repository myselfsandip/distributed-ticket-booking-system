import { Router } from "express";
import {
  commitReservationController,
  createEventController,
  getEventController,
  listEventsController,
  reconcileController,
  releaseReservationController,
  reserveStockController,
  updateEventController,
} from "../controllers/inventory.controller.js";
import {
  attachGatewayUser,
  requireInternalSecret,
  requireRoles,
} from "../middlewares/gatewayAuth.middleware.js";

export const publicRoutes = Router();
publicRoutes.use(attachGatewayUser);
publicRoutes.get("/events", listEventsController);
publicRoutes.get("/events/:id", getEventController);
publicRoutes.post("/events", requireRoles("organizer", "admin"), createEventController);
publicRoutes.patch("/events/:id", requireRoles("organizer", "admin"), updateEventController);

export const internalRoutes = Router();
internalRoutes.use(requireInternalSecret);
internalRoutes.post("/reservations", reserveStockController);
internalRoutes.post("/reservations/:orderId/commit", commitReservationController);
internalRoutes.post("/reservations/:orderId/release", releaseReservationController);
internalRoutes.post("/reconcile", reconcileController);
