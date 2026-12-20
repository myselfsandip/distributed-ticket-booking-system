import type { Request, Response } from "express";
import { asyncHandler } from "../config/asyncHandler.js";
import { Env } from "../config/env.config.js";
import { HTTPSTATUS } from "../config/http.config.js";
import * as authService from "../services/auth.service.js";
import { UnauthorizedException } from "../utils/app-error.js";
import { ErrorCodeEnum } from "../utils/error-code.enum.js";
import { REFRESH_TOKEN_TTL_MS } from "../utils/jwt.js";
import {
  loginSchema,
  refreshSchema,
  registerSchema,
  updateProfileSchema,
} from "../validators/auth.validator.js";

const REFRESH_COOKIE_NAME = "refresh_token";

const cookieOptions = {
  httpOnly: true,
  secure: Env.COOKIE_SECURE,
  sameSite: Env.COOKIE_SAME_SITE,
  maxAge: REFRESH_TOKEN_TTL_MS,
  path: "/",
};

const extractMeta = (req: Request) => ({
  ipAddress: req.ip,
  userAgent: req.headers["user-agent"],
  correlationId: req.correlationId,
});

export const registerController = asyncHandler(async (req: Request, res: Response) => {
  const input = registerSchema.parse(req.body);
  const { user, accessToken, refreshToken } = await authService.registerUser(
    input,
    extractMeta(req)
  );

  res.cookie(REFRESH_COOKIE_NAME, refreshToken, cookieOptions);
  res.status(HTTPSTATUS.CREATED).json({
    message: "Account created successfully",
    data: { user, accessToken, refreshToken },
  });
});

export const loginController = asyncHandler(async (req: Request, res: Response) => {
  const input = loginSchema.parse(req.body);
  const { user, accessToken, refreshToken } = await authService.loginUser(
    input,
    extractMeta(req)
  );

  res.cookie(REFRESH_COOKIE_NAME, refreshToken, cookieOptions);
  res.status(HTTPSTATUS.OK).json({
    message: "Signed in successfully",
    data: { user, accessToken, refreshToken },
  });
});

export const refreshController = asyncHandler(async (req: Request, res: Response) => {
  const body = refreshSchema.parse(req.body ?? {});
  const token = body.refreshToken ?? req.cookies?.[REFRESH_COOKIE_NAME];

  if (!token || typeof token !== "string") {
    throw new UnauthorizedException(
      "Refresh token is required",
      ErrorCodeEnum.AUTH_TOKEN_NOT_FOUND
    );
  }

  const { user, accessToken, refreshToken } = await authService.refreshSession(
    token,
    extractMeta(req)
  );

  res.cookie(REFRESH_COOKIE_NAME, refreshToken, cookieOptions);
  res.status(HTTPSTATUS.OK).json({
    message: "Token refreshed",
    data: { user, accessToken, refreshToken },
  });
});

export const logoutController = asyncHandler(async (req: Request, res: Response) => {
  const token = req.body?.refreshToken ?? req.cookies?.[REFRESH_COOKIE_NAME];
  await authService.logoutSession(
    typeof token === "string" ? token : undefined,
    req.user?.id,
    extractMeta(req)
  );
  res.clearCookie(REFRESH_COOKIE_NAME, { path: "/" });
  res.status(HTTPSTATUS.OK).json({ message: "Signed out successfully" });
});

export const logoutAllController = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new UnauthorizedException("Authentication required");
  }
  await authService.revokeAllSessions(req.user.id, extractMeta(req));
  res.clearCookie(REFRESH_COOKIE_NAME, { path: "/" });
  res.status(HTTPSTATUS.OK).json({ message: "Signed out from all devices" });
});

export const meController = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new UnauthorizedException("Authentication required");
  }
  res.status(HTTPSTATUS.OK).json({
    message: "Profile loaded",
    data: { user: req.user },
  });
});

export const updateProfileController = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new UnauthorizedException("Authentication required");
  }
  const input = updateProfileSchema.parse(req.body);
  const user = await authService.updateUserProfile(req.user.id, input);
  res.status(HTTPSTATUS.OK).json({
    message: "Profile updated",
    data: { user },
  });
});
