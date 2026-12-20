"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, LogOut, ShieldCheck, User as UserIcon } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiRequest } from "@/lib/api-client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";

export default function ProfilePage() {
  const router = useRouter();
  const { user, isLoading, isDemoAuth, logout } = useAuth();
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [revoking, setRevoking] = useState(false);

  useEffect(() => {
    if (user?.name) setName(user.name);
  }, [user]);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-28">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-md px-4 py-24 text-center">
        <UserIcon className="mx-auto size-10 text-muted-foreground/60" />
        <h1 className="mt-4 text-2xl font-semibold tracking-tight">Sign in to view your profile</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Manage your account details, role permissions, and active refresh sessions.
        </p>
        <Button className="mt-6" asChild>
          <Link href="/login">Sign in</Link>
        </Button>
      </div>
    );
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      if (isDemoAuth) {
        toast.info("Demo profile changes are read-only. Sign in via Postgres auth to save.");
      } else {
        await apiRequest("/auth/me", {
          method: "PATCH",
          body: JSON.stringify({ name: name.trim() }),
        });
        toast.success("Profile updated");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update profile");
    } finally {
      setSaving(false);
    }
  };

  const handleLogoutAll = async () => {
    setRevoking(true);
    try {
      if (!isDemoAuth) {
        await apiRequest("/auth/logout-all", { method: "POST" });
      }
      await logout();
      toast.success("Signed out from all devices");
      router.push("/login");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to revoke sessions");
    } finally {
      setRevoking(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl px-4 pb-20 pt-10 sm:px-6">
      <div className="mb-8 space-y-1">
        <h1 className="text-3xl font-semibold tracking-tight">Account &amp; Security</h1>
        <p className="text-sm text-muted-foreground">
          Manage your gateway identity and active JWT refresh sessions.
        </p>
      </div>

      <div className="space-y-6">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Profile details</CardTitle>
              <div className="flex items-center gap-1.5">
                <Badge variant="outline" className="font-mono text-[10px] uppercase">
                  {user.role.replace("_", " ")}
                </Badge>
                {isDemoAuth && <Badge variant="warning">Demo</Badge>}
              </div>
            </div>
            <CardDescription>{user.email}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSave} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="name">Display name</Label>
                <Input
                  id="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  minLength={2}
                />
              </div>
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="size-4 animate-spin" />}
                Save changes
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="size-4 text-emerald-500" />
              Active sessions
            </CardTitle>
            <CardDescription>
              Refresh tokens are SHA-256 hashed in PostgreSQL with reuse detection. Revoking all
              sessions immediately invalidates every device.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Separator />
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-muted-foreground">
                Sign out from this browser and revoke all other active refresh tokens.
              </p>
              <Button
                variant="destructive"
                size="sm"
                disabled={revoking}
                onClick={handleLogoutAll}
                className="shrink-0"
              >
                {revoking ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <LogOut className="size-3.5" />
                )}
                Revoke all sessions
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
