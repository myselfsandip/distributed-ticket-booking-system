import type { ErrorRequestHandler, Response } from "express";
import { ZodError } from "zod";
import { HTTPSTATUS } from "../config/http.config.js";
import { logger } from "../config/logger.js";
import { AppError } from "../utils/app-error.js";
import { ErrorCodeEnum } from "../utils/error-code.enum.js";

const formatZodError = (res: Response, error: ZodError, correlationId?: string) => {
  return res.status(HTTPSTATUS.BAD_REQUEST).json({
    message: "Validation failed",
    errorCode: ErrorCodeEnum.VALIDATION_ERROR,
    correlationId,
    errors: error.issues.map((issue) => ({
      field: issue.path.join("."),
      message: issue.message,
    })),
  });
};

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  if (error instanceof ZodError) {
    formatZodError(res, error, req.correlationId);
    return;
  }

  if (error instanceof AppError) {
    res.status(error.statusCode).json({
      message: error.message,
      errorCode: error.errorCode,
      correlationId: req.correlationId,
    });
    return;
  }

  // Postgres CHECK constraint violation (e.g., available >= 0)
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "23514"
  ) {
    res.status(HTTPSTATUS.CONFLICT).json({
      message: "Stock invariant violated — request rejected",
      errorCode: ErrorCodeEnum.STOCK_INSUFFICIENT,
      correlationId: req.correlationId,
    });
    return;
  }

  logger.error("Unhandled inventory error", {
    correlationId: req.correlationId,
    path: req.path,
    method: req.method,
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });

  res.status(HTTPSTATUS.INTERNAL_SERVER_ERROR).json({
    message: "Internal server error",
    errorCode: ErrorCodeEnum.INTERNAL_SERVER_ERROR,
    correlationId: req.correlationId,
  });
};
