import { Router } from "express";
import {
  loginController,
  logoutAllController,
  logoutController,
  meController,
  refreshController,
  registerController,
  updateProfileController,
} from "../controllers/auth.controller.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { authLimiter } from "../middlewares/rateLimiter.middleware.js";

const router = Router();

router.post("/register", authLimiter, registerController);
router.post("/login", authLimiter, loginController);
router.post("/refresh", refreshController);
router.post("/logout", logoutController);
router.post("/logout-all", authenticate, logoutAllController);
router.get("/me", authenticate, meController);
router.patch("/me", authenticate, updateProfileController);

export default router;
