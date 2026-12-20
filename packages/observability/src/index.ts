import type { NextFunction, Request, RequestHandler, Response } from "express";
import client from "prom-client";

export interface ServiceMetrics {
  register: client.Registry;
  httpRequestsTotal: client.Counter<"method" | "route" | "status_code">;
  httpRequestDurationMs: client.Histogram<"method" | "route" | "status_code">;
  domainEventsTotal: client.Counter<"event_type" | "outcome">;
  middleware: RequestHandler;
  handler: RequestHandler;
}

export const createServiceMetrics = (serviceName: string): ServiceMetrics => {
  const register = new client.Registry();
  register.setDefaultLabels({ service: serviceName });
  client.collectDefaultMetrics({ register });

  const httpRequestsTotal = new client.Counter({
    name: "passflow_http_requests_total",
    help: "Total HTTP requests handled by the service",
    labelNames: ["method", "route", "status_code"],
    registers: [register],
  });

  const httpRequestDurationMs = new client.Histogram({
    name: "passflow_http_request_duration_ms",
    help: "HTTP request latency distribution in milliseconds",
    labelNames: ["method", "route", "status_code"],
    buckets: [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000],
    registers: [register],
  });

  const domainEventsTotal = new client.Counter({
    name: "passflow_domain_events_total",
    help: "Domain commands and events processed by the service",
    labelNames: ["event_type", "outcome"],
    registers: [register],
  });

  const middleware: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
    if (req.path === "/metrics") return next();
    const start = performance.now();
    res.on("finish", () => {
      const durationMs = performance.now() - start;
      const route =
        typeof req.route?.path === "string"
          ? `${req.baseUrl}${req.route.path}`
          : req.path.replace(/\/[a-z]+_[A-Za-z0-9_-]+/g, "/:id");
      const labels = {
        method: req.method,
        route,
        status_code: String(res.statusCode),
      };
      httpRequestsTotal.inc(labels);
      httpRequestDurationMs.observe(labels, durationMs);
    });
    next();
  };

  const handler: RequestHandler = async (_req: Request, res: Response) => {
    res.setHeader("Content-Type", register.contentType);
    res.end(await register.metrics());
  };

  return {
    register,
    httpRequestsTotal,
    httpRequestDurationMs,
    domainEventsTotal,
    middleware,
    handler,
  };
};
