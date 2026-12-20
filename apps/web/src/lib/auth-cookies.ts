import Cookies from "js-cookie";

const ACCESS_COOKIE = "passflow_access_token";
const REFRESH_COOKIE = "passflow_refresh_token";
const DEMO_USER_KEY = "passflow_demo_user";

export const getAccessToken = (): string | undefined => Cookies.get(ACCESS_COOKIE);
export const getRefreshToken = (): string | undefined => Cookies.get(REFRESH_COOKIE);

export const setAuthTokens = (accessToken: string, refreshToken?: string): void => {
  const isHttps = typeof window !== "undefined" && window.location.protocol === "https:";
  Cookies.set(ACCESS_COOKIE, accessToken, {
    expires: 1, // 1 day cookie wrapper; JWT itself governs expiry
    sameSite: "lax",
    secure: isHttps,
    path: "/",
  });
  if (refreshToken) {
    Cookies.set(REFRESH_COOKIE, refreshToken, {
      expires: 7,
      sameSite: "lax",
      secure: isHttps,
      path: "/",
    });
  }
};

export const clearAuthTokens = (): void => {
  Cookies.remove(ACCESS_COOKIE, { path: "/" });
  Cookies.remove(REFRESH_COOKIE, { path: "/" });
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(DEMO_USER_KEY);
  }
};

export const saveDemoUser = (json: string): void => {
  if (typeof window !== "undefined") {
    window.localStorage.setItem(DEMO_USER_KEY, json);
  }
};

export const loadDemoUser = (): string | null => {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(DEMO_USER_KEY);
};
