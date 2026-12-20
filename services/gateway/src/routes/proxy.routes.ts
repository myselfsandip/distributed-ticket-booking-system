import { Router } from "express";
import { Env } from "../config/env.config.js";
import {
  authenticate,
  authorize,
  optionalAuthenticate,
  requireIdempotencyKey,
} from "../middlewares/auth.middleware.js";
import { orderLimiter } from "../middlewares/rateLimiter.middleware.js";
import { createUpstreamProxy } from "../utils/proxy.js";

const router = Router();

const inventoryProxy = createUpstreamProxy({
  targetBaseUrl: Env.INVENTORY_SERVICE_URL,
  serviceName: "inventory",
});

const ordersProxy = createUpstreamProxy({
  targetBaseUrl: Env.ORDERS_SERVICE_URL,
  serviceName: "orders",
});

const queueSseProxy = createUpstreamProxy({
  targetBaseUrl: Env.ORDERS_SERVICE_URL,
  serviceName: "orders",
  sse: true,
});

const paymentsWebhookProxy = createUpstreamProxy({
  targetBaseUrl: Env.PAYMENTS_SERVICE_URL,
  serviceName: "payments",
  preserveRawBody: true,
});

const ticketsProxy = createUpstreamProxy({
  targetBaseUrl: Env.TICKETS_SERVICE_URL,
  serviceName: "tickets",
});

const adminLiveSseProxy = createUpstreamProxy({
  targetBaseUrl: Env.TICKETS_SERVICE_URL,
  serviceName: "tickets",
  sse: true,
});

// Events catalog (cacheable reads, organizer/admin writes)
router.get("/events", optionalAuthenticate, inventoryProxy);
router.get("/events/:id", optionalAuthenticate, inventoryProxy);
router.post("/events", authenticate, authorize("organizer", "admin"), inventoryProxy);
router.patch("/events/:id", authenticate, authorize("organizer", "admin"), inventoryProxy);

// Waiting room queue
router.post("/queue/join", authenticate, ordersProxy);
router.get("/queue/status", authenticate, queueSseProxy);

// Orders saga (requires Idempotency-Key on creation)
router.post("/orders", authenticate, orderLimiter, requireIdempotencyKey, ordersProxy);
router.get("/orders", authenticate, ordersProxy);
router.get("/orders/:id", authenticate, ordersProxy);
router.post("/orders/:id/simulate-payment", authenticate, ordersProxy);

// Razorpay webhook (raw body preserved for HMAC-SHA256 verification)
router.post("/webhooks/razorpay", paymentsWebhookProxy);

// Tickets & Ed25519 QR codes
router.get("/tickets", authenticate, ticketsProxy);
router.get("/tickets/:id/qr", authenticate, ticketsProxy);
router.post("/tickets/:id/transfer", authenticate, ticketsProxy);

// Scanner PWA endpoints (gate_staff & admin)
router.post(
  "/scanner/devices/register",
  authenticate,
  authorize("gate_staff", "admin"),
  ticketsProxy
);
router.get(
  "/scanner/events/:id/manifest",
  authenticate,
  authorize("gate_staff", "admin"),
  ticketsProxy
);
router.post(
  "/scanner/verify",
  authenticate,
  authorize("gate_staff", "admin"),
  ticketsProxy
);
router.post(
  "/scanner/sync",
  authenticate,
  authorize("gate_staff", "admin"),
  ticketsProxy
);

// Organizer / Admin live monitoring
router.get(
  "/admin/events/:id/live",
  authenticate,
  authorize("organizer", "admin"),
  adminLiveSseProxy
);
router.get(
  "/admin/sagas",
  authenticate,
  authorize("organizer", "admin"),
  ordersProxy
);

export default router;
