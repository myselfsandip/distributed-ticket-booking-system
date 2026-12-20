"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  Clock,
  Lock,
  MapPin,
  Minus,
  Plus,
  ShieldCheck,
  Ticket,
  Users,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiRequest, DEMO_FALLBACK_ENABLED } from "@/lib/api-client";
import { demoStore } from "@/lib/demo-store";
import type { EventItem } from "@/lib/types";
import { cn, formatEventDate, formatEventTime, formatPaise, generateIdempotencyKey } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";

export default function EventDetailPage() {
  const { id } = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const queueToken = searchParams.get("queueToken") ?? undefined;

  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [submitting, setSubmitting] = useState(false);

  const { data: event, isLoading } = useQuery<EventItem | undefined>({
    queryKey: ["event", id],
    queryFn: async () => {
      try {
        const res = await apiRequest<{ data: EventItem }>(`/events/${id}`, { skipAuth: true });
        return res.data;
      } catch (err) {
        if (DEMO_FALLBACK_ENABLED) {
          return demoStore.getEvent(id);
        }
        throw err;
      }
    },
  });

  const summary = useMemo(() => {
    if (!event) return { count: 0, totalPaise: 0, items: [] as Array<{ name: string; qty: number; subtotal: number }> };
    let count = 0;
    let totalPaise = 0;
    const items: Array<{ name: string; qty: number; subtotal: number }> = [];
    for (const tier of event.tiers) {
      const qty = quantities[tier.id] ?? 0;
      if (qty > 0) {
        count += qty;
        const subtotal = qty * tier.pricePaise;
        totalPaise += subtotal;
        items.push({ name: tier.name, qty, subtotal });
      }
    }
    return { count, totalPaise, items };
  }, [event, quantities]);

  const adjustQty = (tierId: string, delta: number, maxAvailable: number) => {
    setQuantities((prev) => {
      const next = Math.max(0, Math.min(Math.min(6, maxAvailable), (prev[tierId] ?? 0) + delta));
      return { ...prev, [tierId]: next };
    });
  };

  const handleCheckout = async () => {
    if (!event) return;
    if (summary.count === 0) {
      toast.error("Select at least one ticket tier");
      return;
    }

    // If waiting room is active and user hasn't received a queue token yet, send them to the waiting room
    if (event.waitingRoomEnabled && event.status === "QUEUE_LIVE" && !queueToken) {
      router.push(`/events/${event.id}/queue`);
      return;
    }

    setSubmitting(true);
    const selections = Object.entries(quantities)
      .filter(([, qty]) => qty > 0)
      .map(([tierId, qty]) => ({ tierId, qty }));

    try {
      const res = await apiRequest<{ data: { id: string } }>("/orders", {
        method: "POST",
        headers: {
          "Idempotency-Key": generateIdempotencyKey(),
          ...(queueToken ? { "x-queue-token": queueToken } : {}),
        },
        body: JSON.stringify({ eventId: event.id, items: selections }),
      });
      await queryClient.invalidateQueries({ queryKey: ["event", id] });
      toast.success("Inventory reserved for 10 minutes");
      router.push(`/checkout/${res.data.id}`);
    } catch (err) {
      if (DEMO_FALLBACK_ENABLED) {
        try {
          const order = demoStore.createReservationOrder({
            eventId: event.id,
            selections,
            user,
            queueToken,
          });
          await queryClient.invalidateQueries({ queryKey: ["event", id] });
          await queryClient.invalidateQueries({ queryKey: ["events"] });
          await queryClient.invalidateQueries({ queryKey: ["orders"] });
          toast.success("Tickets held for 10 minutes — complete payment to confirm");
          router.push(`/checkout/${order.id}`);
        } catch (demoErr) {
          toast.error(demoErr instanceof Error ? demoErr.message : "Could not reserve stock");
        }
      } else {
        toast.error(err instanceof Error ? err.message : "Reservation failed");
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <Skeleton className="h-72 w-full rounded-3xl" />
        <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
          <Skeleton className="h-72 w-full rounded-2xl" />
        </div>
      </div>
    );
  }

  if (!event) {
    return (
      <div className="mx-auto max-w-xl px-4 py-24 text-center">
        <h1 className="text-2xl font-semibold">Event not found</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          This event may have been removed or the link is incorrect.
        </p>
        <Button className="mt-6" asChild>
          <Link href="/">Back to events</Link>
        </Button>
      </div>
    );
  }

  const requiresQueueFirst = event.waitingRoomEnabled && event.status === "QUEUE_LIVE" && !queueToken;

  return (
    <div className="mx-auto max-w-6xl px-4 pb-20 pt-8 sm:px-6">
      <Link
        href="/"
        className="mb-5 inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" />
        All events
      </Link>

      {/* Hero Cover */}
      <div className="relative h-64 overflow-hidden rounded-3xl border border-border bg-muted sm:h-80 lg:h-[360px]">
        <img src={event.coverImage} alt={event.title} className="h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />
        <div className="absolute bottom-6 left-6 right-6 flex flex-col gap-3 sm:bottom-8 sm:left-8 sm:right-8">
          <div className="flex flex-wrap items-center gap-2">
            <Badge className="bg-white/95 text-zinc-950">{event.category}</Badge>
            {event.status === "QUEUE_LIVE" && (
              <Badge variant="warning" className="bg-amber-400/95 text-zinc-950 border-transparent">
                <Users className="size-3" />
                Waiting room active
              </Badge>
            )}
            {queueToken && (
              <Badge variant="success" className="bg-emerald-500 text-white border-transparent">
                <Check className="size-3" />
                Queue token verified
              </Badge>
            )}
          </div>
          <h1 className="max-w-3xl text-3xl font-semibold tracking-tight text-white sm:text-4xl">
            {event.title}
          </h1>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-zinc-200 sm:text-sm">
            <span className="inline-flex items-center gap-1.5">
              <Calendar className="size-4" />
              {formatEventDate(event.startsAt)} · {formatEventTime(event.startsAt)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="size-4" />
              {event.venue}, {event.city}
            </span>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="mt-10 grid grid-cols-1 gap-8 lg:grid-cols-3">
        <div className="space-y-8 lg:col-span-2">
          {/* Waiting room callout */}
          {requiresQueueFirst && (
            <div className="flex flex-col gap-4 rounded-2xl border border-amber-300/60 bg-amber-50/70 p-5 dark:border-amber-500/30 dark:bg-amber-500/10 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-amber-950 dark:text-amber-200">
                  High-demand on-sale queue is enabled
                </p>
                <p className="text-xs leading-relaxed text-amber-900/80 dark:text-amber-200/80">
                  Join the Redis-backed waiting room to receive a short-lived signed token required
                  for checkout.
                </p>
              </div>
              <Button variant="default" size="sm" asChild className="shrink-0">
                <Link href={`/events/${event.id}/queue`}>
                  Enter waiting room
                  <ArrowRight className="size-3.5" />
                </Link>
              </Button>
            </div>
          )}

          {/* About */}
          <section>
            <h2 className="text-lg font-semibold tracking-tight">About this event</h2>
            <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">
              {event.description}
            </p>
            <div className="mt-4 flex flex-wrap gap-2 text-xs text-muted-foreground">
              <span className="rounded-lg border border-border bg-card px-3 py-1.5">
                Hosted by <strong className="font-medium text-foreground">{event.organizerName}</strong>
              </span>
              <span className="rounded-lg border border-border bg-card px-3 py-1.5">
                Doors open {formatEventTime(event.doorsOpenAt)}
              </span>
              <span className="rounded-lg border border-border bg-card px-3 py-1.5">
                {event.gates.length} entry {event.gates.length === 1 ? "gate" : "gates"}
              </span>
            </div>
          </section>

          <Separator />

          {/* Tiers */}
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold tracking-tight">Select ticket tiers</h2>
              <span className="font-mono text-[11px] text-muted-foreground">
                sold + reserved + available = total
              </span>
            </div>

            <div className="space-y-3">
              {event.tiers.map((tier) => {
                const qty = quantities[tier.id] ?? 0;
                const soldOut = tier.available <= 0 || event.status === "SOLD_OUT";
                const pctUsed =
                  tier.total > 0 ? Math.round(((tier.total - tier.available) / tier.total) * 100) : 100;

                return (
                  <Card
                    key={tier.id}
                    className={cn(
                      "transition-all",
                      qty > 0 && "border-foreground/50 ring-1 ring-foreground/10",
                      soldOut && "opacity-70"
                    )}
                  >
                    <CardContent className="p-5">
                      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-base font-semibold tracking-tight">{tier.name}</h3>
                            {tier.available > 0 && tier.available <= 20 && (
                              <Badge variant="warning">Only {tier.available} left</Badge>
                            )}
                            {soldOut && <Badge variant="outline">Sold out</Badge>}
                          </div>
                          <p className="text-xs leading-relaxed text-muted-foreground">
                            {tier.description}
                          </p>
                          <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
                            {tier.perks.map((perk) => (
                              <span
                                key={perk}
                                className="inline-flex items-center gap-1 text-[11px] text-muted-foreground"
                              >
                                <Check className="size-3 text-emerald-500" />
                                {perk}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-5 sm:flex-col sm:items-end sm:gap-3">
                          <div className="text-left sm:text-right">
                            <span className="font-mono text-lg font-semibold text-foreground">
                              {formatPaise(tier.pricePaise)}
                            </span>
                            <span className="block text-[10px] text-muted-foreground">
                              per ticket
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5 rounded-xl border border-border bg-background p-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-7 rounded-lg"
                              onClick={() => adjustQty(tier.id, -1, tier.available)}
                              disabled={qty === 0 || soldOut}
                              aria-label={`Decrease ${tier.name}`}
                            >
                              <Minus className="size-3.5" />
                            </Button>
                            <span className="w-7 text-center font-mono text-sm font-semibold">
                              {qty}
                            </span>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-7 rounded-lg"
                              onClick={() => adjustQty(tier.id, 1, tier.available)}
                              disabled={soldOut || qty >= Math.min(6, tier.available)}
                              aria-label={`Increase ${tier.name}`}
                            >
                              <Plus className="size-3.5" />
                            </Button>
                          </div>
                        </div>
                      </div>

                      {/* Inventory transparency bar */}
                      <div className="mt-4 space-y-1.5 border-t border-border/60 pt-3">
                        <Progress
                          value={pctUsed}
                          className="h-1"
                          indicatorClassName={
                            soldOut
                              ? "bg-muted-foreground/40"
                              : pctUsed > 80
                                ? "bg-amber-500"
                                : "bg-emerald-500"
                          }
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-muted-foreground">
                          <span>avail: {tier.available}</span>
                          <span>held: {tier.reserved}</span>
                          <span>sold: {tier.sold}</span>
                          <span>total: {tier.total}</span>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </section>
        </div>

        {/* Sticky Reservation Summary */}
        <aside className="lg:sticky lg:top-24 lg:self-start">
          <Card className="overflow-hidden">
            <div className="border-b border-border/70 bg-muted/40 px-6 py-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold tracking-tight">Order summary</span>
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
                  <Clock className="size-3" />
                  10m hold
                </span>
              </div>
            </div>

            <CardContent className="space-y-5 p-6">
              {summary.items.length === 0 ? (
                <div className="flex flex-col items-center py-6 text-center">
                  <Ticket className="size-7 text-muted-foreground/50" />
                  <p className="mt-2 text-xs text-muted-foreground">
                    Choose ticket quantities on the left to reserve inventory.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {summary.items.map((item) => (
                    <div key={item.name} className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground">
                        {item.qty} × {item.name}
                      </span>
                      <span className="font-mono font-medium text-foreground">
                        {formatPaise(item.subtotal)}
                      </span>
                    </div>
                  ))}
                  <Separator />
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm font-semibold">Total</span>
                    <span className="font-mono text-xl font-semibold text-foreground">
                      {formatPaise(summary.totalPaise)}
                    </span>
                  </div>
                </div>
              )}

              <Button
                size="lg"
                className="w-full"
                disabled={submitting || (event.status === "SOLD_OUT" && !requiresQueueFirst) || (!requiresQueueFirst && summary.count === 0)}
                onClick={handleCheckout}
              >
                {requiresQueueFirst ? (
                  <>
                    Join waiting room
                    <ArrowRight className="size-4" />
                  </>
                ) : (
                  <>
                    {submitting ? "Reserving stock..." : "Reserve & checkout"}
                    <ArrowRight className="size-4" />
                  </>
                )}
              </Button>

              <div className="space-y-2 rounded-xl border border-border/70 bg-muted/30 p-3.5 text-[11px] text-muted-foreground">
                <div className="flex items-center gap-2">
                  <Lock className="size-3.5 text-foreground/70" />
                  <span>Protected by unique `Idempotency-Key`</span>
                </div>
                <div className="flex items-center gap-2">
                  <ShieldCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Double-checked in Redis + PostgreSQL</span>
                </div>
              </div>
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}
