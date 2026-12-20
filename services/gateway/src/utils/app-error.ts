import { HTTPSTATUS, type HttpStatusCodeType } from "../config/http.config.js";
import { ErrorCodeEnum, type ErrorCodeEnumType } from "./error-code.enum.js";

export class AppError extends Error {
  public readonly statusCode: HttpStatusCodeType;
  public readonly errorCode: ErrorCodeEnumType;

  constructor(
    message: string,
    statusCode: HttpStatusCodeType = HTTPSTATUS.INTERNAL_SERVER_ERROR,
    errorCode: ErrorCodeEnumType = ErrorCodeEnum.INTERNAL_SERVER_ERROR
  ) {
    super(message);
    this.statusCode = statusCode;
    this.errorCode = errorCode;
    Error.captureStackTrace(this, this.constructor);
  }
}

export class BadRequestException extends AppError {
  constructor(message = "Bad Request", errorCode: ErrorCodeEnumType = ErrorCodeEnum.VALIDATION_ERROR) {
    super(message, HTTPSTATUS.BAD_REQUEST, errorCode);
  }
}

export class UnauthorizedException extends AppError {
  constructor(message = "Unauthorized", errorCode: ErrorCodeEnumType = ErrorCodeEnum.ACCESS_UNAUTHORIZED) {
    super(message, HTTPSTATUS.UNAUTHORIZED, errorCode);
  }
}

export class ForbiddenException extends AppError {
  constructor(message = "Forbidden", errorCode: ErrorCodeEnumType = ErrorCodeEnum.ACCESS_DENIED) {
    super(message, HTTPSTATUS.FORBIDDEN, errorCode);
  }
}

export class NotFoundException extends AppError {
  constructor(message = "Resource not found", errorCode: ErrorCodeEnumType = ErrorCodeEnum.RESOURCE_NOT_FOUND) {
    super(message, HTTPSTATUS.NOT_FOUND, errorCode);
  }
}

export class ConflictException extends AppError {
  constructor(message = "Conflict", errorCode: ErrorCodeEnumType = ErrorCodeEnum.AUTH_EMAIL_ALREADY_EXISTS) {
    super(message, HTTPSTATUS.CONFLICT, errorCode);
  }
}
