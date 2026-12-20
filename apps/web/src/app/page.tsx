"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  ArrowUpRight,
  Calendar,
  Clock,
  Layers,
  MapPin,
  QrCode,
  Search,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { apiRequest, DEMO_FALLBACK_ENABLED } from "@/lib/api-client";
import { demoStore } from "@/lib/demo-store";
import type { EventItem, EventStatus } from "@/lib/types";
import { cn, formatEventDate, formatPaise } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";

const CATEGORIES = ["All", "Music", "Tech", "Comedy", "Design", "Sports"] as const;

const STATUS_META: Record<
  EventStatus,
  { label: string; variant: "success" | "warning" | "info" | "outline"; dot?: string }
> = {
  ON_SALE: { label: "On sale", variant: "success", dot: "bg-emerald-500" },
  QUEUE_LIVE: { label: "Queue live", variant: "warning", dot: "bg-amber-500 animate-pulse-soft" },
  UPCOMING: { label: "Upcoming", variant: "info", dot: "bg-sky-500" },
  SOLD_OUT: { label: "Sold out", variant: "outline" },
};

export default function EventsHomePage() {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("All");
  const [onlyAvailable, setOnlyAvailable] = useState(false);

  const { data: events = [], isLoading } = useQuery<EventItem[]>({
    queryKey: ["events"],
    queryFn: async () => {
      try {
        const res = await apiRequest<{ data: EventItem[] }>("/events", { skipAuth: true });
        return res.data;
      } catch (err) {
        if (DEMO_FALLBACK_ENABLED) {
          return demoStore.getEvents();
        }
        throw err;
      }
    },
  });

  const filtered = useMemo(() => {
    return events.filter((evt) => {
      const matchesCategory = category === "All" || evt.category === category;
      const q = search.trim().toLowerCase();
      const matchesQuery =
        !q ||
        evt.title.toLowerCase().includes(q) ||
        evt.city.toLowerCase().includes(q) ||
        evt.venue.toLowerCase().includes(q) ||
        evt.organizerName.toLowerCase().includes(q);
      const totalAvail = evt.tiers.reduce((sum, t) => sum + t.available, 0);
      const matchesAvail = !onlyAvailable || (totalAvail > 0 && evt.status !== "SOLD_OUT");
      return matchesCategory && matchesQuery && matchesAvail;
    });
  }, [events, category, search, onlyAvailable]);

  return (
    <div className="pb-20">
      {/* Editorial Minimalist Hero */}
      <section className="relative overflow-hidden border-b border-border/70 bg-subtle-grid">
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-background/40 via-background/70 to-background" />
        <div className="relative mx-auto max-w-6xl px-4 pb-14 pt-16 sm:px-6 sm:pb-16 sm:pt-20">
          <div className="max-w-2xl">
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-muted-foreground shadow-xs">
              <span className="size-1.5 rounded-full bg-emerald-500" />
              Two-layer Redis + PostgreSQL inventory control
            </div>

            <h1 className="text-balance text-4xl font-semibold tracking-[-0.035em] text-foreground sm:text-5xl lg:text-[54px] lg:leading-[1.06]">
              Live tickets, engineered to never oversell.
            </h1>

            <p className="mt-4 max-w-xl text-pretty text-base leading-relaxed text-muted-foreground sm:text-[17px]">
              Discover concerts, summits, and intimate shows backed by saga-orchestrated
              checkout, fair waiting rooms, and single-use Ed25519 QR check-in.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Button size="lg" asChild>
                <a href="#catalog">
                  Browse events
                  <ArrowRight className="size-4" />
                </a>
              </Button>
              <Button variant="outline" size="lg" asChild>
                <Link href="/scan">
                  <QrCode className="size-4" />
                  Open scanner
                </Link>
              </Button>
            </div>
          </div>

          {/* Clean architectural proof strip */}
          <div className="mt-12 grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              {
                icon: ShieldCheck,
                title: "0 oversold tickets",
                desc: "Atomic Lua gate + Postgres CHECK constraints",
              },
              {
                icon: Layers,
                title: "Recoverable checkout saga",
                desc: "Transactional outbox, idempotency keys & refunds",
              },
              {
                icon: QrCode,
                title: "Offline-first gate verify",
                desc: "Ed25519 signed QR passes with duplicate detection",
              },
            ].map((item) => (
              <div
                key={item.title}
                className="flex items-start gap-3 rounded-2xl border border-border/80 bg-card/85 p-4 backdrop-blur-sm"
              >
                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-foreground">
                  <item.icon className="size-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold tracking-tight text-foreground">
                    {item.title}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{item.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Catalog Section */}
      <section id="catalog" className="mx-auto max-w-6xl px-4 pt-12 sm:px-6">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-foreground">
              Upcoming events
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {filtered.length} {filtered.length === 1 ? "experience" : "experiences"} curated
              across India
            </p>
          </div>

          {/* Search input */}
          <div className="relative w-full sm:w-80">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search event, venue, or city..."
              className="h-10 w-full rounded-xl border border-border bg-card pl-10 pr-4 text-sm text-foreground shadow-xs placeholder:text-muted-foreground/80 transition-colors focus:border-foreground/40 focus:outline-none focus:ring-2 focus:ring-ring/15"
            />
          </div>
        </div>

        {/* Category & filter bar */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {CATEGORIES.map((cat) => {
              const active = category === cat;
              return (
                <button
                  key={cat}
                  onClick={() => setCategory(cat)}
                  className={cn(
                    "rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all cursor-pointer",
                    active
                      ? "border-foreground bg-foreground text-background shadow-xs"
                      : "border-border bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                  )}
                >
                  {cat}
                </button>
              );
            })}
          </div>

          <button
            onClick={() => setOnlyAvailable((prev) => !prev)}
            className={cn(
              "inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all cursor-pointer",
              onlyAvailable
                ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-400"
                : "border-border bg-card text-muted-foreground hover:text-foreground"
            )}
          >
            <span
              className={cn(
                "size-1.5 rounded-full",
                onlyAvailable ? "bg-emerald-500" : "bg-muted-foreground/50"
              )}
            />
            Available only
          </button>
        </div>

        {/* Event Cards Grid */}
        {isLoading ? (
          <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="overflow-hidden rounded-2xl border border-border bg-card">
                <Skeleton className="aspect-[16/10] w-full rounded-none" />
                <div className="space-y-3 p-5">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-5 w-3/4" />
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="h-2 w-full" />
                </div>
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="mt-10 flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/50 px-6 py-16 text-center">
            <Sparkles className="size-8 text-muted-foreground/60" />
            <h3 className="mt-3 text-base font-semibold">No matching events</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Try clearing your filters or searching a different city.
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-4"
              onClick={() => {
                setSearch("");
                setCategory("All");
                setOnlyAvailable(false);
              }}
            >
              Reset filters
            </Button>
          </div>
        ) : (
          <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {filtered.map((evt) => {
              const status = STATUS_META[evt.status];
              const minPrice = Math.min(...evt.tiers.map((t) => t.pricePaise));
              const totalSeats = evt.tiers.reduce((s, t) => s + t.total, 0);
              const totalAvail = evt.tiers.reduce((s, t) => s + t.available, 0);
              const pctClaimed =
                totalSeats > 0 ? Math.round(((totalSeats - totalAvail) / totalSeats) * 100) : 100;

              return (
                <Link
                  key={evt.id}
                  href={`/events/${evt.id}`}
                  className="group flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all duration-200 hover:-translate-y-0.5 hover:border-foreground/25 hover:shadow-md"
                >
                  {/* Image */}
                  <div className="relative aspect-[16/10] w-full overflow-hidden bg-muted">
                    <img
                      src={evt.coverImage}
                      alt={evt.title}
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent" />
                    <div className="absolute left-3.5 top-3.5 flex items-center gap-1.5">
                      <Badge
                        variant={status.variant}
                        className="border-white/20 bg-white/95 text-zinc-900 shadow-sm backdrop-blur-sm dark:bg-zinc-950/90 dark:text-zinc-100"
                      >
                        {status.dot && <span className={cn("size-1.5 rounded-full", status.dot)} />}
                        {status.label}
                      </Badge>
                    </div>
                    <div className="absolute bottom-3 left-3.5 right-3.5 flex items-center justify-between text-xs font-medium text-white">
                      <span className="rounded-md bg-black/45 px-2 py-0.5 backdrop-blur-sm">
                        {evt.category}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md bg-black/45 px-2 py-0.5 font-mono text-[11px] backdrop-blur-sm">
                        <MapPin className="size-3" />
                        {evt.city}
                      </span>
                    </div>
                  </div>

                  {/* Body */}
                  <div className="flex flex-1 flex-col p-5">
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Calendar className="size-3.5" />
                      <span>{formatEventDate(evt.startsAt)}</span>
                      {evt.waitingRoomEnabled && evt.status === "QUEUE_LIVE" && (
                        <>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                            <Clock className="size-3" />
                            Queue active
                          </span>
                        </>
                      )}
                    </div>

                    <h3 className="mt-2 text-[17px] font-semibold tracking-tight text-foreground transition-colors group-hover:text-primary">
                      {evt.title}
                    </h3>
                    <p className="mt-1 line-clamp-2 text-[13px] leading-relaxed text-muted-foreground">
                      {evt.subtitle}
                    </p>

                    <div className="mt-auto pt-5">
                      {/* Stock bar */}
                      <div className="mb-2 flex items-center justify-between text-[11px] text-muted-foreground">
                        <span className="font-mono">
                          {totalAvail > 0 ? `${totalAvail} of ${totalSeats} left` : "All tiers claimed"}
                        </span>
                        <span className="font-mono">{pctClaimed}%</span>
                      </div>
                      <Progress
                        value={pctClaimed}
                        indicatorClassName={
                          evt.status === "SOLD_OUT"
                            ? "bg-muted-foreground/50"
                            : pctClaimed > 80
                              ? "bg-amber-500"
                              : "bg-emerald-500"
                        }
                      />

                      {/* Footer price row */}
                      <div className="mt-4 flex items-center justify-between border-t border-border/70 pt-3.5">
                        <div>
                          <span className="block text-[10px] uppercase tracking-wider text-muted-foreground">
                            From
                          </span>
                          <span className="font-mono text-base font-semibold text-foreground">
                            {formatPaise(minPrice)}
                          </span>
                        </div>
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-foreground transition-transform group-hover:translate-x-0.5">
                          {evt.status === "QUEUE_LIVE"
                            ? "Join queue"
                            : evt.status === "SOLD_OUT"
                              ? "Details"
                              : "Book pass"}
                          <ArrowUpRight className="size-3.5" />
                        </span>
                      </div>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
