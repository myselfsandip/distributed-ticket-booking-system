import crypto from "node:crypto";
import jwt, { type JwtPayload, type SignOptions } from "jsonwebtoken";
import { Env } from "../config/env.config.js";
import type { UserRole } from "../db/schema.js";

export interface AccessTokenPayload extends JwtPayload {
  sub: string;
  email: string;
  role: UserRole;
  type: "access";
}

export interface RefreshTokenPayload extends JwtPayload {
  sub: string;
  sid: string;
  type: "refresh";
}

const parseDurationMs = (value: string): number => {
  const match = /^(\d+)([smhd])$/.exec(value.trim());
  if (!match) return 7 * 24 * 60 * 60 * 1000;
  const amount = Number(match[1]);
  const unit = match[2];
  const multipliers: Record<string, number> = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  return amount * multipliers[unit];
};

export const ACCESS_TOKEN_TTL_MS = parseDurationMs(Env.JWT_ACCESS_EXPIRES_IN);
export const REFRESH_TOKEN_TTL_MS = parseDurationMs(Env.JWT_REFRESH_EXPIRES_IN);

export const signAccessToken = (user: { id: string; email: string; role: UserRole }): string => {
  return jwt.sign(
    { sub: user.id, email: user.email, role: user.role, type: "access" },
    Env.JWT_ACCESS_SECRET,
    { expiresIn: Env.JWT_ACCESS_EXPIRES_IN as SignOptions["expiresIn"] }
  );
};

export const signRefreshToken = (userId: string, sessionId: string): string => {
  return jwt.sign(
    { sub: userId, sid: sessionId, type: "refresh" },
    Env.JWT_REFRESH_SECRET,
    { expiresIn: Env.JWT_REFRESH_EXPIRES_IN as SignOptions["expiresIn"] }
  );
};

export const verifyAccessToken = (token: string): AccessTokenPayload => {
  const payload = jwt.verify(token, Env.JWT_ACCESS_SECRET) as AccessTokenPayload;
  if (payload.type !== "access" || !payload.sub) {
    throw new Error("Invalid access token type");
  }
  return payload;
};

export const verifyRefreshToken = (token: string): RefreshTokenPayload => {
  const payload = jwt.verify(token, Env.JWT_REFRESH_SECRET) as RefreshTokenPayload;
  if (payload.type !== "refresh" || !payload.sub || !payload.sid) {
    throw new Error("Invalid refresh token type");
  }
  return payload;
};

export const hashToken = (token: string): string => {
  return crypto.createHash("sha256").update(token).digest("hex");
};
