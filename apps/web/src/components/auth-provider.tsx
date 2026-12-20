"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { apiRequest, ApiError } from "@/lib/api-client";
import {
  clearAuthTokens,
  getAccessToken,
  loadDemoUser,
  saveDemoUser,
  setAuthTokens,
} from "@/lib/auth-cookies";
import type { User, UserRole } from "@/lib/types";

interface AuthContextValue {
  user: User | null;
  isLoading: boolean;
  isDemoAuth: boolean;
  login: (email: string, password: string) => Promise<{ user: User; demo: boolean }>;
  register: (input: {
    name: string;
    email: string;
    password: string;
    role: Exclude<UserRole, "admin">;
  }) => Promise<{ user: User; demo: boolean }>;
  loginAsDemoRole: (role: UserRole) => User;
  logout: () => Promise<void>;
}

const DEMO_USERS: Record<UserRole, User> = {
  customer: {
    id: "demo_customer",
    email: "customer@passflow.dev",
    name: "Aarav Mehta",
    role: "customer",
    avatarUrl: null,
    createdAt: new Date().toISOString(),
  },
  organizer: {
    id: "demo_organizer",
    email: "organizer@passflow.dev",
    name: "Priya Sharma",
    role: "organizer",
    avatarUrl: null,
    createdAt: new Date().toISOString(),
  },
  gate_staff: {
    id: "demo_gate_staff",
    email: "gate@passflow.dev",
    name: "Rohan Verma",
    role: "gate_staff",
    avatarUrl: null,
    createdAt: new Date().toISOString(),
  },
  admin: {
    id: "demo_admin",
    email: "admin@passflow.dev",
    name: "System Admin",
    role: "admin",
    avatarUrl: null,
    createdAt: new Date().toISOString(),
  },
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isDemoAuth, setIsDemoAuth] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const bootstrap = async () => {
      const token = getAccessToken();
      if (token) {
        try {
          const res = await apiRequest<{ data: { user: User } }>("/auth/me");
          if (active) {
            setUser(res.data.user);
            setIsDemoAuth(false);
            setIsLoading(false);
            return;
          }
        } catch (err) {
          if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
            clearAuthTokens();
          }
        }
      }

      const cachedDemo = loadDemoUser();
      if (cachedDemo && active) {
        try {
          setUser(JSON.parse(cachedDemo) as User);
          setIsDemoAuth(true);
        } catch {
          clearAuthTokens();
        }
      }
      if (active) setIsLoading(false);
    };

    void bootstrap();
    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await apiRequest<{
      data: { user: User; accessToken: string; refreshToken: string };
    }>("/auth/login", {
      method: "POST",
      skipAuth: true,
      body: JSON.stringify({ email, password }),
    });
    setAuthTokens(res.data.accessToken, res.data.refreshToken);
    setUser(res.data.user);
    setIsDemoAuth(false);
    return { user: res.data.user, demo: false };
  }, []);

  const register = useCallback(
    async (input: {
      name: string;
      email: string;
      password: string;
      role: Exclude<UserRole, "admin">;
    }) => {
      const res = await apiRequest<{
        data: { user: User; accessToken: string; refreshToken: string };
      }>("/auth/register", {
        method: "POST",
        skipAuth: true,
        body: JSON.stringify(input),
      });
      setAuthTokens(res.data.accessToken, res.data.refreshToken);
      setUser(res.data.user);
      setIsDemoAuth(false);
      return { user: res.data.user, demo: false };
    },
    []
  );

  const loginAsDemoRole = useCallback((role: UserRole) => {
    const demoUser = DEMO_USERS[role];
    saveDemoUser(JSON.stringify(demoUser));
    setUser(demoUser);
    setIsDemoAuth(true);
    return demoUser;
  }, []);

  const logout = useCallback(async () => {
    if (!isDemoAuth) {
      try {
        await apiRequest("/auth/logout", { method: "POST" });
      } catch {
        // Proceed with local sign-out even if gateway is unreachable
      }
    }
    clearAuthTokens();
    setUser(null);
    setIsDemoAuth(false);
  }, [isDemoAuth]);

  return (
    <AuthContext.Provider
      value={{ user, isLoading, isDemoAuth, login, register, loginAsDemoRole, logout }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
