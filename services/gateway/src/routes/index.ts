import { Router } from "express";
import authRoutes from "./auth.routes.js";
import proxyRoutes from "./proxy.routes.js";
import { statusController } from "../controllers/health.controller.js";

const router = Router();

router.get("/status", statusController);
router.use("/auth", authRoutes);
router.use("/", proxyRoutes);

export default router;
