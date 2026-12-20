import {
  clearAuthTokens,
  getAccessToken,
  getRefreshToken,
  setAuthTokens,
} from "./auth-cookies";

export const GATEWAY_URL =
  process.env.NEXT_PUBLIC_GATEWAY_URL ?? "http://localhost:4000/api/v1";

export const DEMO_FALLBACK_ENABLED =
  process.env.NEXT_PUBLIC_ENABLE_DEMO_FALLBACK !== "false";

export class ApiError extends Error {
  status: number;
  errorCode?: string;
  correlationId?: string;

  constructor(message: string, status: number, errorCode?: string, correlationId?: string) {
    super(message);
    this.status = status;
    this.errorCode = errorCode;
    this.correlationId = correlationId;
  }
}

let refreshPromise: Promise<string | null> | null = null;

async function attemptTokenRefresh(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    const refreshToken = getRefreshToken();
    try {
      const res = await fetch(`${GATEWAY_URL}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(refreshToken ? { refreshToken } : {}),
      });
      if (!res.ok) {
        clearAuthTokens();
        return null;
      }
      const json = await res.json();
      const nextAccess = json?.data?.accessToken as string | undefined;
      const nextRefresh = json?.data?.refreshToken as string | undefined;
      if (nextAccess) {
        setAuthTokens(nextAccess, nextRefresh);
        return nextAccess;
      }
      return null;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

interface RequestOptions extends RequestInit {
  skipAuth?: boolean;
  retry?: boolean;
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const { skipAuth = false, retry = true, headers, ...rest } = options;

  const finalHeaders = new Headers(headers);
  if (rest.body && !finalHeaders.has("Content-Type")) {
    finalHeaders.set("Content-Type", "application/json");
  }

  if (!skipAuth) {
    const token = getAccessToken();
    if (token) {
      finalHeaders.set("Authorization", `Bearer ${token}`);
    }
  }

  let res: Response;
  try {
    res = await fetch(`${GATEWAY_URL}${path}`, {
      ...rest,
      headers: finalHeaders,
      credentials: "include",
    });
  } catch {
    throw new ApiError("Gateway unreachable", 0, "NETWORK_ERROR");
  }

  if (res.status === 401 && !skipAuth && retry) {
    const nextToken = await attemptTokenRefresh();
    if (nextToken) {
      return apiRequest<T>(path, { ...options, retry: false });
    }
  }

  const contentType = res.headers.get("content-type") ?? "";
  const isJson = contentType.includes("application/json");
  const payload = isJson ? await res.json() : await res.text();

  if (!res.ok) {
    const errObj = typeof payload === "object" && payload !== null ? payload : {};
    throw new ApiError(
      (errObj as { message?: string }).message ?? `Request failed (${res.status})`,
      res.status,
      (errObj as { errorCode?: string }).errorCode,
      (errObj as { correlationId?: string }).correlationId
    );
  }

  return payload as T;
}
