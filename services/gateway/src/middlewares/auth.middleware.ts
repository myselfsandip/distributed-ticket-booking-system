import type { Request, Response, NextFunction } from "express";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { users, type UserRole } from "../db/schema.js";
import { asyncHandler } from "../config/asyncHandler.js";
import { verifyAccessToken } from "../utils/jwt.js";
import { ForbiddenException, UnauthorizedException } from "../utils/app-error.js";
import { ErrorCodeEnum } from "../utils/error-code.enum.js";

const extractBearerToken = (req: Request): string | null => {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookieToken = req.cookies?.access_token;
  if (typeof cookieToken === "string" && cookieToken.length > 0) {
    return cookieToken;
  }
  return null;
};

const resolveUserFromToken = async (token: string) => {
  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch (err) {
    const isExpired = err instanceof Error && err.name === "TokenExpiredError";
    throw new UnauthorizedException(
      isExpired ? "Access token expired" : "Invalid access token",
      isExpired ? ErrorCodeEnum.AUTH_TOKEN_EXPIRED : ErrorCodeEnum.AUTH_INVALID_TOKEN
    );
  }

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      avatarUrl: users.avatarUrl,
      isActive: users.isActive,
      createdAt: users.createdAt,
      updatedAt: users.updatedAt,
    })
    .from(users)
    .where(eq(users.id, payload.sub))
    .limit(1);

  if (!user) {
    throw new UnauthorizedException("User not found", ErrorCodeEnum.AUTH_USER_NOT_FOUND);
  }
  if (!user.isActive) {
    throw new ForbiddenException("Account is suspended", ErrorCodeEnum.AUTH_USER_BANNED);
  }

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    avatarUrl: user.avatarUrl,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
};

export const authenticate = asyncHandler(
  async (req: Request, _res: Response, next: NextFunction) => {
    const token = extractBearerToken(req);
    if (!token) {
      throw new UnauthorizedException(
        "Authentication required",
        ErrorCodeEnum.AUTH_TOKEN_NOT_FOUND
      );
    }
    req.user = await resolveUserFromToken(token);
    next();
  }
);

export const optionalAuthenticate = asyncHandler(
  async (req: Request, _res: Response, next: NextFunction) => {
    const token = extractBearerToken(req);
    if (token) {
      try {
        req.user = await resolveUserFromToken(token);
      } catch {
        // Ignore invalid optional tokens on public routes
      }
    }
    next();
  }
);

export const authorize =
  (...allowedRoles: UserRole[]) =>
  (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      return next(
        new UnauthorizedException("Authentication required", ErrorCodeEnum.AUTH_TOKEN_NOT_FOUND)
      );
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new ForbiddenException(
          `Role '${req.user.role}' is not permitted to access this resource`,
          ErrorCodeEnum.ACCESS_DENIED
        )
      );
    }
    next();
  };

export const requireIdempotencyKey = (
  req: Request,
  _res: Response,
  next: NextFunction
): void => {
  const key = req.headers["idempotency-key"];
  if (typeof key !== "string" || key.trim().length < 8) {
    return next(
      new ForbiddenException(
        "A valid Idempotency-Key header (min 8 chars) is required",
        ErrorCodeEnum.IDEMPOTENCY_KEY_REQUIRED
      )
    );
  }
  next();
};
