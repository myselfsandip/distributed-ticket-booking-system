import crypto from "node:crypto";
import type { Request, Response } from "express";
import { Env } from "../config/env.config.js";
import { HTTPSTATUS } from "../config/http.config.js";
import { logger } from "../config/logger.js";
import { ErrorCodeEnum } from "./error-code.enum.js";

export interface ProxyOptions {
  targetBaseUrl: string;
  serviceName: string;
  pathRewrite?: (originalUrl: string) => string;
  preserveRawBody?: boolean;
  sse?: boolean;
  timeoutMs?: number;
}

const FORWARDED_HEADERS = [
  "content-type",
  "accept",
  "idempotency-key",
  "x-queue-token",
  "x-razorpay-signature",
  "x-razorpay-event-id",
  "x-device-id",
  "x-gate-id",
  "last-event-id",
];

const signInternalHeaders = (userId?: string, role?: string, correlationId?: string): string => {
  const payload = `${userId ?? "anon"}:${role ?? "guest"}:${correlationId ?? ""}`;
  return crypto.createHmac("sha256", Env.INTERNAL_GATEWAY_SECRET).update(payload).digest("hex");
};

export const createUpstreamProxy = (options: ProxyOptions) => {
  const {
    targetBaseUrl,
    serviceName,
    pathRewrite,
    preserveRawBody = false,
    sse = false,
    timeoutMs = 15_000,
  } = options;

  return async (req: Request, res: Response): Promise<void> => {
    const rewrittenPath = pathRewrite ? pathRewrite(req.originalUrl) : req.originalUrl;
    const targetUrl = `${targetBaseUrl.replace(/\/$/, "")}${rewrittenPath}`;

    const headers: Record<string, string> = {};
    for (const headerName of FORWARDED_HEADERS) {
      const value = req.headers[headerName];
      if (typeof value === "string") {
        headers[headerName] = value;
      }
    }

    if (req.correlationId) {
      headers["x-correlation-id"] = req.correlationId;
    }

    if (req.user) {
      headers["x-user-id"] = req.user.id;
      headers["x-user-email"] = req.user.email;
      headers["x-user-role"] = req.user.role;
    }

    headers["x-gateway-signature"] = signInternalHeaders(
      req.user?.id,
      req.user?.role,
      req.correlationId
    );

    const hasBody = !["GET", "HEAD"].includes(req.method.toUpperCase());
    let body: BodyInit | undefined;
    if (hasBody) {
      if (preserveRawBody && req.rawBody) {
        body = new Uint8Array(req.rawBody);
      } else if (req.body !== undefined) {
        body = JSON.stringify(req.body);
        headers["content-type"] = headers["content-type"] ?? "application/json";
      }
    }

    const controller = new AbortController();
    const timer = sse ? undefined : setTimeout(() => controller.abort(), timeoutMs);

    try {
      const upstreamRes = await fetch(targetUrl, {
        method: req.method,
        headers,
        body,
        signal: controller.signal,
      });

      if (timer) clearTimeout(timer);

      res.status(upstreamRes.status);

      const contentType = upstreamRes.headers.get("content-type");
      if (contentType) {
        res.setHeader("content-type", contentType);
      }
      const cacheControl = upstreamRes.headers.get("cache-control");
      if (cacheControl) {
        res.setHeader("cache-control", cacheControl);
      }

      if (sse && upstreamRes.body) {
        res.setHeader("connection", "keep-alive");
        res.setHeader("x-accel-buffering", "no");
        res.flushHeaders();

        const reader = upstreamRes.body.getReader();
        req.on("close", () => {
          reader.cancel().catch(() => {});
          controller.abort();
        });

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(value);
        }
        res.end();
        return;
      }

      const buffer = Buffer.from(await upstreamRes.arrayBuffer());
      res.send(buffer);
    } catch (error) {
      if (timer) clearTimeout(timer);
      logger.warn(`Upstream service '${serviceName}' unavailable`, {
        correlationId: req.correlationId,
        targetUrl,
        error: error instanceof Error ? error.message : String(error),
      });

      if (!res.headersSent) {
        res.status(HTTPSTATUS.SERVICE_UNAVAILABLE).json({
          message: `${serviceName} service is currently unavailable`,
          errorCode: ErrorCodeEnum.UPSTREAM_UNAVAILABLE,
          service: serviceName,
          correlationId: req.correlationId,
        });
      }
    }
  };
};
