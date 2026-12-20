import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { Env } from "../config/env.config.js";
import { ForbiddenException, UnauthorizedException } from "../utils/app-error.js";
import type { GatewayUser } from "../@types/express.d.js";

const expectedSignature = (userId: string, role: string, correlationId: string): string => {
  const payload = `${userId}:${role}:${correlationId}`;
  return crypto.createHmac("sha256", Env.INTERNAL_GATEWAY_SECRET).update(payload).digest("hex");
};

const verifyGatewaySignature = (req: Request): boolean => {
  const sig = req.headers["x-gateway-signature"];
  if (typeof sig !== "string" || !sig) return false;

  const userId = typeof req.headers["x-user-id"] === "string" ? req.headers["x-user-id"] : "anon";
  const role = typeof req.headers["x-user-role"] === "string" ? req.headers["x-user-role"] : "guest";
  const correlationId = req.correlationId ?? "";
  const expected = expectedSignature(userId, role, correlationId);

  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

export const requireGatewayUser = (req: Request, _res: Response, next: NextFunction): void => {
  const userId = req.headers["x-user-id"];
  const userRole = req.headers["x-user-role"];
  const userEmail = req.headers["x-user-email"];

  if (
    typeof userId === "string" &&
    typeof userRole === "string" &&
    verifyGatewaySignature(req)
  ) {
    req.user = {
      id: userId,
      email: typeof userEmail === "string" ? userEmail : "",
      role: userRole as GatewayUser["role"],
    };
    return next();
  }
  return next(new UnauthorizedException("Authenticated gateway context required"));
};

export const requireRoles =
  (...allowedRoles: GatewayUser["role"][]) =>
  (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      return next(new UnauthorizedException("Authenticated gateway context required"));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(new ForbiddenException("Insufficient role for this action"));
    }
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
