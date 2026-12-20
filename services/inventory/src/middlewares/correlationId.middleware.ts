import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";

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
