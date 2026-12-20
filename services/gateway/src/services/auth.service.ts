import { and, eq, isNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../db/index.js";
import { sessions, users, type UserRole } from "../db/schema.js";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from "../utils/app-error.js";
import { ErrorCodeEnum } from "../utils/error-code.enum.js";
import {
  REFRESH_TOKEN_TTL_MS,
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from "../utils/jwt.js";
import { comparePassword, hashPassword } from "../utils/password.js";
import type {
  LoginInput,
  RegisterInput,
  UpdateProfileInput,
} from "../validators/auth.validator.js";
import { recordAuditLog } from "./audit.service.js";

interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
  correlationId?: string;
}

const toSafeUser = (user: {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  avatarUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
}) => ({
  id: user.id,
  email: user.email,
  name: user.name,
  role: user.role,
  avatarUrl: user.avatarUrl,
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
});

const issueSessionTokens = async (
  user: { id: string; email: string; role: UserRole },
  meta: RequestMeta
) => {
  const sessionId = `ses_${nanoid(16)}`;
  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user.id, sessionId);
  const refreshTokenHash = hashToken(refreshToken);
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

  await db.insert(sessions).values({
    id: sessionId,
    userId: user.id,
    refreshTokenHash,
    userAgent: meta.userAgent ?? null,
    ipAddress: meta.ipAddress ?? null,
    expiresAt,
  });

  return { accessToken, refreshToken, sessionId };
};

export const registerUser = async (input: RegisterInput, meta: RequestMeta) => {
  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, input.email))
    .limit(1);

  if (existing) {
    throw new ConflictException(
      "An account with this email already exists",
      ErrorCodeEnum.AUTH_EMAIL_ALREADY_EXISTS
    );
  }

  const passwordHash = await hashPassword(input.password);

  const [created] = await db
    .insert(users)
    .values({
      name: input.name,
      email: input.email,
      passwordHash,
      role: input.role,
    })
    .returning();

  const { accessToken, refreshToken } = await issueSessionTokens(created, meta);

  void recordAuditLog({
    userId: created.id,
    action: "auth.register",
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    correlationId: meta.correlationId,
    metadata: { role: created.role },
  });

  return { user: toSafeUser(created), accessToken, refreshToken };
};

export const loginUser = async (input: LoginInput, meta: RequestMeta) => {
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, input.email))
    .limit(1);

  if (!user) {
    throw new UnauthorizedException(
      "Invalid email or password",
      ErrorCodeEnum.AUTH_INVALID_CREDENTIALS
    );
  }

  if (!user.isActive) {
    throw new ForbiddenException(
      "This account has been suspended",
      ErrorCodeEnum.AUTH_USER_BANNED
    );
  }

  const valid = await comparePassword(input.password, user.passwordHash);
  if (!valid) {
    throw new UnauthorizedException(
      "Invalid email or password",
      ErrorCodeEnum.AUTH_INVALID_CREDENTIALS
    );
  }

  const { accessToken, refreshToken } = await issueSessionTokens(user, meta);

  void recordAuditLog({
    userId: user.id,
    action: "auth.login",
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    correlationId: meta.correlationId,
  });

  return { user: toSafeUser(user), accessToken, refreshToken };
};

export const refreshSession = async (rawRefreshToken: string, meta: RequestMeta) => {
  let payload;
  try {
    payload = verifyRefreshToken(rawRefreshToken);
  } catch {
    throw new UnauthorizedException(
      "Invalid or expired refresh token",
      ErrorCodeEnum.AUTH_INVALID_TOKEN
    );
  }

  const tokenHash = hashToken(rawRefreshToken);

  const [existingSession] = await db
    .select()
    .from(sessions)
    .where(eq(sessions.id, payload.sid))
    .limit(1);

  if (!existingSession || existingSession.userId !== payload.sub) {
    throw new UnauthorizedException("Session not found", ErrorCodeEnum.AUTH_INVALID_TOKEN);
  }

  // Reuse detection: if a revoked session token is replayed, revoke all sessions for the user
  if (existingSession.revokedAt) {
    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.userId, payload.sub), isNull(sessions.revokedAt)));

    void recordAuditLog({
      userId: payload.sub,
      action: "auth.refresh_reuse_detected",
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      correlationId: meta.correlationId,
    });

    throw new UnauthorizedException(
      "Session compromised; please sign in again",
      ErrorCodeEnum.AUTH_INVALID_TOKEN
    );
  }

  if (existingSession.refreshTokenHash !== tokenHash) {
    throw new UnauthorizedException("Invalid refresh token", ErrorCodeEnum.AUTH_INVALID_TOKEN);
  }

  if (existingSession.expiresAt.getTime() <= Date.now()) {
    throw new UnauthorizedException("Refresh token expired", ErrorCodeEnum.AUTH_TOKEN_EXPIRED);
  }

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, payload.sub))
    .limit(1);

  if (!user || !user.isActive) {
    throw new UnauthorizedException("User unavailable", ErrorCodeEnum.AUTH_USER_NOT_FOUND);
  }

  // Rotate refresh token atomically
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(eq(sessions.id, existingSession.id));

  const { accessToken, refreshToken } = await issueSessionTokens(user, meta);

  return { user: toSafeUser(user), accessToken, refreshToken };
};

export const logoutSession = async (rawRefreshToken: string | undefined, userId?: string, meta?: RequestMeta) => {
  if (rawRefreshToken) {
    const tokenHash = hashToken(rawRefreshToken);
    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(eq(sessions.refreshTokenHash, tokenHash));
  }

  if (userId) {
    void recordAuditLog({
      userId,
      action: "auth.logout",
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      correlationId: meta?.correlationId,
    });
  }
};

export const revokeAllSessions = async (userId: string, meta?: RequestMeta) => {
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));

  void recordAuditLog({
    userId,
    action: "auth.logout_all",
    ipAddress: meta?.ipAddress,
    userAgent: meta?.userAgent,
    correlationId: meta?.correlationId,
  });
};

export const updateUserProfile = async (userId: string, input: UpdateProfileInput) => {
  if (input.name === undefined && input.avatarUrl === undefined) {
    throw new BadRequestException("No profile fields provided to update");
  }

  const [updated] = await db
    .update(users)
    .set({
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId))
    .returning();

  if (!updated) {
    throw new UnauthorizedException("User not found", ErrorCodeEnum.AUTH_USER_NOT_FOUND);
  }

  return toSafeUser(updated);
};
