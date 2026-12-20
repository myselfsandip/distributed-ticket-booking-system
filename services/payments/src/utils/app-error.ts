import { HTTPSTATUS, type HttpStatusCodeType } from "../config/http.config.js";

export class AppError extends Error {
  public readonly statusCode: HttpStatusCodeType;
  public readonly errorCode: string;

  constructor(
    message: string,
    statusCode: HttpStatusCodeType = HTTPSTATUS.INTERNAL_SERVER_ERROR,
    errorCode = "INTERNAL_SERVER_ERROR"
  ) {
    super(message);
    this.statusCode = statusCode;
    this.errorCode = errorCode;
    Error.captureStackTrace(this, this.constructor);
  }
}

export class BadRequestException extends AppError {
  constructor(message = "Bad Request", errorCode = "VALIDATION_ERROR") {
    super(message, HTTPSTATUS.BAD_REQUEST, errorCode);
  }
}

export class UnauthorizedException extends AppError {
  constructor(message = "Unauthorized", errorCode = "ACCESS_UNAUTHORIZED") {
    super(message, HTTPSTATUS.UNAUTHORIZED, errorCode);
  }
}

export class NotFoundException extends AppError {
  constructor(message = "Resource not found", errorCode = "RESOURCE_NOT_FOUND") {
    super(message, HTTPSTATUS.NOT_FOUND, errorCode);
  }
}
