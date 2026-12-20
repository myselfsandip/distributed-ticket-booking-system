"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRight, Loader2, ShieldCheck, Ticket } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { ApiError } from "@/lib/api-client";
import type { UserRole } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const DEMO_ROLES: Array<{ role: UserRole; label: string; email: string }> = [
  { role: "customer", label: "Customer", email: "customer@passflow.dev" },
  { role: "organizer", label: "Organizer", email: "organizer@passflow.dev" },
  { role: "gate_staff", label: "Gate Staff", email: "gate@passflow.dev" },
  { role: "admin", label: "Admin", email: "admin@passflow.dev" },
];

export default function LoginPage() {
  const router = useRouter();
  const { login, loginAsDemoRole } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await login(email, password);
      toast.success("Welcome back to Passflow");
      router.push("/");
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        toast.error("Gateway offline — start services/gateway or use a demo session below.");
      } else {
        toast.error(err instanceof Error ? err.message : "Sign in failed");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = (role: UserRole, label: string) => {
    loginAsDemoRole(role);
    toast.success(`Signed in as demo ${label}`);
    if (role === "gate_staff") {
      router.push("/scan");
    } else if (role === "organizer" || role === "admin") {
      router.push("/admin");
    } else {
      router.push("/");
    }
  };

  return (
    <div className="mx-auto flex min-h-[calc(100vh-9rem)] max-w-5xl items-center justify-center px-4 py-12 sm:px-6">
      <div className="grid w-full grid-cols-1 overflow-hidden rounded-3xl border border-border bg-card shadow-sm md:grid-cols-2">
        {/* Left editorial panel */}
        <div className="relative hidden flex-col justify-between bg-zinc-950 p-10 text-zinc-50 md:flex">
          <div className="bg-subtle-grid pointer-events-none absolute inset-0 opacity-25" />
          <div className="relative flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-xl bg-white text-zinc-950">
              <Ticket className="size-4" />
            </div>
            <span className="text-[15px] font-semibold tracking-tight">passflow</span>
          </div>

          <div className="relative space-y-4">
            <p className="font-mono text-xs uppercase tracking-widest text-emerald-400">
              API Gateway Auth · Drizzle + Postgres
            </p>
            <h2 className="text-3xl font-semibold tracking-tight leading-tight">
              Secure sessions with rotating refresh tokens.
            </h2>
            <p className="text-sm leading-relaxed text-zinc-400">
              Authenticate once at the gateway to reserve limited inventory, stream queue
              positions over SSE, access Ed25519 QR tickets, and operate gate scanners.
            </p>
          </div>

          <div className="relative flex items-center gap-2 text-xs text-zinc-400">
            <ShieldCheck className="size-4 text-emerald-400" />
            <span>JWT access + hashed refresh rotation with reuse detection</span>
          </div>
        </div>

        {/* Right form panel */}
        <div className="p-8 sm:p-10">
          <div className="mb-7">
            <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
            <p className="mt-1.5 text-sm text-muted-foreground">
              Enter your credentials to access your tickets or console.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                placeholder="you@domain.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
              />
            </div>

            <Button type="submit" size="lg" className="w-full" disabled={loading}>
              {loading ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <>
                  Sign in
                  <ArrowRight className="size-4" />
                </>
              )}
            </Button>
          </form>

          {/* Instant Demo Role Access */}
          <div className="mt-8 border-t border-border pt-6">
            <p className="mb-3 text-xs font-medium text-muted-foreground">
              Quick demo sessions (works without Postgres running)
            </p>
            <div className="grid grid-cols-2 gap-2">
              {DEMO_ROLES.map((item) => (
                <button
                  key={item.role}
                  type="button"
                  onClick={() => handleDemoLogin(item.role, item.label)}
                  className="flex flex-col items-start rounded-xl border border-border bg-background px-3 py-2.5 text-left transition-colors hover:border-foreground/30 hover:bg-secondary/60 cursor-pointer"
                >
                  <span className="text-xs font-semibold text-foreground">{item.label}</span>
                  <span className="mt-0.5 w-full truncate font-mono text-[10px] text-muted-foreground">
                    {item.email}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <p className="mt-6 text-center text-xs text-muted-foreground">
            Don&apos;t have an account?{" "}
            <Link href="/register" className="font-medium text-foreground hover:underline">
              Create one
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
