"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useQuery } from "@tanstack/react-query";
import {
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  QrCode,
  Receipt,
  Sun,
  Ticket,
  User as UserIcon,
  X,
} from "lucide-react";
import { apiRequest } from "@/lib/api-client";
import type { GatewayStatus, UserRole } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useAuth } from "./auth-provider";
import { Avatar, AvatarFallback } from "./ui/avatar";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

const NAV_ITEMS: Array<{
  href: string;
  label: string;
  roles?: UserRole[];
}> = [
  { href: "/", label: "Events" },
  { href: "/orders", label: "Orders", roles: ["customer", "admin"] },
  { href: "/tickets", label: "My Tickets", roles: ["customer", "admin"] },
  { href: "/scan", label: "Scanner", roles: ["gate_staff", "admin"] },
  { href: "/admin", label: "Console", roles: ["organizer", "admin"] },
];

export function SiteHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, isDemoAuth, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const { data: gatewayStatus } = useQuery({
    queryKey: ["gateway-status"],
    queryFn: () => apiRequest<{ data: GatewayStatus }>("/status", { skipAuth: true }),
    refetchInterval: 30_000,
    retry: 0,
  });

  const isGatewayOnline = gatewayStatus?.data?.gateway === "online";
  const initials = user?.name
    ? user.name
        .split(" ")
        .map((n) => n[0])
        .join("")
        .slice(0, 2)
        .toUpperCase()
    : "?";

  const visibleNavItems = NAV_ITEMS.filter(
    (item) => !item.roles || (!!user && item.roles.includes(user.role))
  );

  const handleLogout = async () => {
    await logout();
    router.push("/");
  };

  return (
    <header className="sticky top-0 z-40 w-full border-b border-border/70 bg-background/80 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        {/* Brand */}
        <div className="flex items-center gap-7">
          <Link href="/" className="group flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-xl bg-foreground text-background shadow-xs transition-transform group-hover:scale-105">
              <Ticket className="size-4" strokeWidth={2.2} />
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-[15px] font-semibold tracking-tight text-foreground">
                passflow
              </span>
              <span className="hidden rounded-md bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-600 dark:text-emerald-400 sm:inline">
                v1
              </span>
            </div>
          </Link>

          {/* Desktop nav */}
          <nav className="hidden items-center gap-1 md:flex">
            {visibleNavItems.map((item) => {
              const active =
                item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors",
                    active
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Right actions */}
        <div className="flex items-center gap-2">
          {/* Subtle gateway indicator */}
          <div
            className="hidden items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground lg:flex"
            title={
              isGatewayOnline
                ? "Connected to API Gateway on localhost:4000"
                : "Running with local interactive fallback for unbuilt microservices"
            }
          >
            <span
              className={cn(
                "size-1.5 rounded-full",
                isGatewayOnline ? "bg-emerald-500" : "bg-amber-500 animate-pulse-soft"
              )}
            />
            <span className="font-mono">
              {isGatewayOnline ? "gateway:live" : "demo:mode"}
            </span>
          </div>

          {mounted && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              aria-label="Toggle color theme"
              className="text-muted-foreground hover:text-foreground"
            >
              {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </Button>
          )}

          {user ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="flex items-center gap-2 rounded-full border border-border bg-card p-1 pr-3 transition-colors hover:bg-accent cursor-pointer">
                  <Avatar className="size-7">
                    <AvatarFallback className="text-[11px]">{initials}</AvatarFallback>
                  </Avatar>
                  <span className="hidden max-w-[100px] truncate text-xs font-medium sm:inline">
                    {user.name.split(" ")[0]}
                  </span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="space-y-1 py-2">
                  <p className="text-sm font-semibold text-foreground">{user.name}</p>
                  <p className="truncate text-xs font-normal text-muted-foreground">
                    {user.email}
                  </p>
                  <div className="flex items-center gap-1.5 pt-1">
                    <Badge variant="outline" className="font-mono text-[10px] uppercase">
                      {user.role.replace("_", " ")}
                    </Badge>
                    {isDemoAuth && (
                      <Badge variant="warning" className="text-[10px]">
                        Demo session
                      </Badge>
                    )}
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                {(user.role === "customer" || user.role === "admin") && (
                  <DropdownMenuItem onClick={() => router.push("/tickets")}>
                    <Ticket className="size-4 text-muted-foreground" />
                    My Tickets
                  </DropdownMenuItem>
                )}
                {(user.role === "customer" || user.role === "admin") && (
                  <DropdownMenuItem onClick={() => router.push("/orders")}>
                    <Receipt className="size-4 text-muted-foreground" />
                    Orders & Sagas
                  </DropdownMenuItem>
                )}
                {(user.role === "gate_staff" || user.role === "admin") && (
                  <DropdownMenuItem onClick={() => router.push("/scan")}>
                    <QrCode className="size-4 text-muted-foreground" />
                    Gate Scanner
                  </DropdownMenuItem>
                )}
                {(user.role === "organizer" || user.role === "admin") && (
                  <DropdownMenuItem onClick={() => router.push("/admin")}>
                    <LayoutDashboard className="size-4 text-muted-foreground" />
                    Live Console
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={() => router.push("/profile")}>
                  <UserIcon className="size-4 text-muted-foreground" />
                  Account &amp; Security
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={handleLogout}
                  className="text-rose-600 focus:text-rose-600 dark:text-rose-400"
                >
                  <LogOut className="size-4" />
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <div className="hidden items-center gap-2 sm:flex">
              <Button variant="ghost" size="sm" asChild>
                <Link href="/login">Sign in</Link>
              </Button>
              <Button size="sm" asChild>
                <Link href="/register">Get started</Link>
              </Button>
            </div>
          )}

          {/* Mobile menu button */}
          <Button
            variant="ghost"
            size="icon"
            className="md:hidden"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label="Toggle menu"
          >
            {mobileOpen ? <X className="size-4" /> : <Menu className="size-4" />}
          </Button>
        </div>
      </div>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="border-t border-border bg-card px-4 py-3 md:hidden">
          <nav className="flex flex-col gap-1">
            {visibleNavItems.map((item) => {
              const active =
                item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className={cn(
                    "rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                    active
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:bg-secondary/60"
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
          {!user && (
            <div className="mt-3 flex gap-2 border-t border-border pt-3">
              <Button variant="outline" size="sm" className="flex-1" asChild>
                <Link href="/login" onClick={() => setMobileOpen(false)}>
                  Sign in
                </Link>
              </Button>
              <Button size="sm" className="flex-1" asChild>
                <Link href="/register" onClick={() => setMobileOpen(false)}>
                  Get started
                </Link>
              </Button>
            </div>
          )}
        </div>
      )}
    </header>
  );
}
