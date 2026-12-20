"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRight, Loader2, ShieldCheck, Ticket } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { ApiError } from "@/lib/api-client";
import type { UserRole } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const ROLE_OPTIONS: Array<{
  value: Exclude<UserRole, "admin">;
  label: string;
  desc: string;
}> = [
  { value: "customer", label: "Customer", desc: "Browse & buy QR tickets" },
  { value: "organizer", label: "Organizer", desc: "Publish events & monitor gates" },
  { value: "gate_staff", label: "Gate Staff", desc: "Scan & admit passes" },
];

export default function RegisterPage() {
  const router = useRouter();
  const { register } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Exclude<UserRole, "admin">>("customer");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 8) {
      toast.error("Password must be at least 8 characters");
      return;
    }
    setLoading(true);
    try {
      await register({ name, email, password, role });
      toast.success("Account created — welcome to Passflow!");
      router.push(role === "gate_staff" ? "/scan" : role === "organizer" ? "/admin" : "/");
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) {
        toast.error("Gateway unreachable. Start services/gateway or try demo sign-in on /login.");
      } else {
        toast.error(err instanceof Error ? err.message : "Registration failed");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-[calc(100vh-9rem)] max-w-5xl items-center justify-center px-4 py-12 sm:px-6">
      <div className="grid w-full grid-cols-1 overflow-hidden rounded-3xl border border-border bg-card shadow-sm md:grid-cols-2">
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
              Role-aware onboarding
            </p>
            <h2 className="text-3xl font-semibold tracking-tight leading-tight">
              One gateway, tailored for buyers, organizers, and gate teams.
            </h2>
            <p className="text-sm leading-relaxed text-zinc-400">
              Choose your role to unlock the right surface — from instant QR wallets to live
              entry telemetry and offline-capable scanning.
            </p>
          </div>

          <div className="relative flex items-center gap-2 text-xs text-zinc-400">
            <ShieldCheck className="size-4 text-emerald-400" />
            <span>Persisted in PostgreSQL via Drizzle ORM</span>
          </div>
        </div>

        <div className="p-8 sm:p-10">
          <div className="mb-7">
            <h1 className="text-2xl font-semibold tracking-tight">Create account</h1>
            <p className="mt-1.5 text-sm text-muted-foreground">
              Get started with Passflow in seconds.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="name">Full name</Label>
              <Input
                id="name"
                placeholder="Aarav Mehta"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>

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
                placeholder="Minimum 8 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
                autoComplete="new-password"
              />
            </div>

            <div className="space-y-2 pt-1">
              <Label>Account role</Label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {ROLE_OPTIONS.map((opt) => {
                  const active = role === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setRole(opt.value)}
                      className={cn(
                        "rounded-xl border p-2.5 text-left transition-all cursor-pointer",
                        active
                          ? "border-foreground bg-secondary/80 shadow-xs"
                          : "border-border bg-background hover:border-foreground/30"
                      )}
                    >
                      <span className="block text-xs font-semibold text-foreground">
                        {opt.label}
                      </span>
                      <span className="mt-0.5 block text-[10px] leading-snug text-muted-foreground">
                        {opt.desc}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <Button type="submit" size="lg" className="mt-2 w-full" disabled={loading}>
              {loading ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <>
                  Create account
                  <ArrowRight className="size-4" />
                </>
              )}
            </Button>
          </form>

          <p className="mt-6 text-center text-xs text-muted-foreground">
            Already have an account?{" "}
            <Link href="/login" className="font-medium text-foreground hover:underline">
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
