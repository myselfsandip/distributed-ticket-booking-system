import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import { HTTPSTATUS } from "../config/http.config.js";
import { ErrorCodeEnum } from "../utils/error-code.enum.js";

export const globalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    res.setHeader("Retry-After", "60");
    res.status(HTTPSTATUS.TOO_MANY_REQUESTS).json({
      message: "Too many requests. Please slow down.",
      errorCode: ErrorCodeEnum.RATE_LIMIT_EXCEEDED,
      correlationId: req.correlationId,
    });
  },
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    res.setHeader("Retry-After", "900");
    res.status(HTTPSTATUS.TOO_MANY_REQUESTS).json({
      message: "Too many authentication attempts. Try again later.",
      errorCode: ErrorCodeEnum.AUTH_TOO_MANY_ATTEMPTS,
      correlationId: req.correlationId,
    });
  },
});

export const orderLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id ?? ipKeyGenerator(req.ip ?? "unknown"),
  handler: (req, res) => {
    res.setHeader("Retry-After", "60");
    res.status(HTTPSTATUS.TOO_MANY_REQUESTS).json({
      message: "Order rate limit reached. Please retry in a moment.",
      errorCode: ErrorCodeEnum.RATE_LIMIT_EXCEEDED,
      correlationId: req.correlationId,
    });
  },
});
