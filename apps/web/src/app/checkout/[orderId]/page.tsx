"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  Lock,
  RotateCcw,
  ShieldCheck,
  Ticket,
  XCircle,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiRequest, DEMO_FALLBACK_ENABLED } from "@/lib/api-client";
import { demoStore } from "@/lib/demo-store";
import type { Order, SagaStep } from "@/lib/types";
import { cn, formatEventDate, formatPaise } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";

const HAPPY_PATH_STEPS: Array<{ step: SagaStep; label: string }> = [
  { step: "CREATED", label: "Created" },
  { step: "RESERVED", label: "Stock Reserved" },
  { step: "PAYMENT_PENDING", label: "Payment Pending" },
  { step: "PAID", label: "Payment Captured" },
  { step: "ISSUING_TICKETS", label: "Issuing QR" },
  { step: "CONFIRMED", label: "Confirmed" },
];

const STEP_INDEX: Partial<Record<SagaStep, number>> = {
  CREATED: 0,
  RESERVING: 1,
  RESERVED: 1,
  PAYMENT_PENDING: 2,
  PAID: 3,
  COMMITTING: 3,
  ISSUING_TICKETS: 4,
  CONFIRMED: 5,
};

export default function CheckoutOrderPage() {
  const { orderId } = useParams<{ orderId: string }>();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [processing, setProcessing] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(600);

  const { data: order, isLoading } = useQuery<Order | undefined>({
    queryKey: ["order", orderId],
    queryFn: async () => {
      try {
        const res = await apiRequest<{ data: Order }>(`/orders/${orderId}`);
        return res.data;
      } catch {
        return DEMO_FALLBACK_ENABLED ? demoStore.getOrder(orderId) : undefined;
      }
    },
  });

  useEffect(() => {
    if (!order || order.status !== "PENDING") return;
    const update = () => {
      const diff = Math.max(
        0,
        Math.floor((new Date(order.reservationExpiresAt).getTime() - Date.now()) / 1000)
      );
      setSecondsLeft(diff);
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [order]);

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const ss = String(secondsLeft % 60).padStart(2, "0");

  const runOutcome = async (outcome: "SUCCESS" | "FAIL" | "EXPIRE" | "REFUND_RACE") => {
    if (!order) return;
    setProcessing(outcome);
    try {
      let usedLive = false;
      try {
        await apiRequest(`/orders/${order.id}/simulate-payment`, {
          method: "POST",
          body: JSON.stringify({ outcome }),
        });
        usedLive = true;
      } catch (err) {
        if (!DEMO_FALLBACK_ENABLED) throw err;
      }

      if (!usedLive) {
        await new Promise((r) => setTimeout(r, 500));
        const { issuedTickets } = demoStore.completeOrderSaga(order.id, outcome, user);
        if (outcome === "SUCCESS") {
          toast.success(`Order confirmed! ${issuedTickets.length} signed QR pass(es) issued.`);
        } else if (outcome === "REFUND_RACE") {
          toast.warning("Late webhook caught — automatic refund compensation triggered.");
        } else {
          toast.info("Saga compensated — reserved stock returned to Postgres & Redis.");
        }
      } else {
        if (outcome === "SUCCESS") {
          toast.success("Payment captured — saga committed & issuing signed QR tickets.");
        } else if (outcome === "REFUND_RACE") {
          toast.warning("Late webhook caught — automatic refund compensation triggered.");
        } else {
          toast.info("Saga compensated — reserved stock returned to Postgres & Redis.");
        }
      }

      await queryClient.invalidateQueries({ queryKey: ["order", orderId] });
      await queryClient.invalidateQueries({ queryKey: ["orders"] });
      await queryClient.invalidateQueries({ queryKey: ["tickets"] });
      await queryClient.invalidateQueries({ queryKey: ["events"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed");
    } finally {
      setProcessing(null);
    }
  };

  if (isLoading) {
    return (
      <div className="mx-auto flex max-w-4xl items-center justify-center py-28">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!order) {
    return (
      <div className="mx-auto max-w-xl px-4 py-24 text-center">
        <h1 className="text-2xl font-semibold">Order not found</h1>
        <Button className="mt-6" asChild>
          <Link href="/orders">View orders</Link>
        </Button>
      </div>
    );
  }

  const isFailed = order.status === "EXPIRED" || order.status === "FAILED";
  const isRefunded = order.status === "REFUNDED";
  const isConfirmed = order.status === "CONFIRMED";
  const activeIdx = STEP_INDEX[order.sagaStep] ?? -1;

  return (
    <div className="mx-auto max-w-5xl px-4 pb-20 pt-8 sm:px-6">
      <Link
        href="/orders"
        className="mb-5 inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" />
        All orders
      </Link>

      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs text-muted-foreground">{order.id}</span>
            <Badge
              variant={
                isConfirmed
                  ? "success"
                  : isRefunded
                    ? "info"
                    : isFailed
                      ? "danger"
                      : "warning"
              }
            >
              {order.sagaStep}
            </Badge>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            {isConfirmed
              ? "Tickets confirmed"
              : isRefunded
                ? "Order refunded"
                : isFailed
                  ? "Reservation released"
                  : "Complete your payment"}
          </h1>
          <p className="text-sm text-muted-foreground">
            {order.eventTitle} · {order.eventVenue}
          </p>
        </div>

        {order.status === "PENDING" && (
          <div className="inline-flex items-center gap-2.5 rounded-2xl border border-amber-300/70 bg-amber-50 px-4 py-2.5 dark:border-amber-500/30 dark:bg-amber-500/10">
            <Clock className="size-4 text-amber-600 dark:text-amber-400" />
            <div>
              <span className="block text-[10px] font-medium uppercase tracking-wider text-amber-700 dark:text-amber-300">
                Hold expires in
              </span>
              <span className="font-mono text-lg font-semibold leading-none text-amber-950 dark:text-amber-100">
                {mm}:{ss}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Horizontal Saga Visualizer */}
      <Card className="mt-7 overflow-hidden">
        <div className="flex items-center justify-between border-b border-border bg-muted/40 px-6 py-3">
          <span className="text-xs font-semibold">Order Saga Orchestrator</span>
          <span className="font-mono text-[10px] text-muted-foreground">
            idempotency: {order.idempotencyKey.slice(0, 18)}…
          </span>
        </div>
        <CardContent className="p-6">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
            {HAPPY_PATH_STEPS.map((s, idx) => {
              const done = isConfirmed || (activeIdx > idx && !isFailed && !isRefunded);
              const current = !isConfirmed && activeIdx === idx && !isFailed && !isRefunded;
              return (
                <div
                  key={s.step}
                  className={cn(
                    "relative rounded-xl border p-3 transition-all",
                    done
                      ? "border-emerald-200 bg-emerald-50/70 dark:border-emerald-500/30 dark:bg-emerald-500/10"
                      : current
                        ? "border-foreground bg-secondary/80 shadow-xs"
                        : "border-border bg-background opacity-60"
                  )}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] text-muted-foreground">
                      0{idx + 1}
                    </span>
                    {done ? (
                      <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : current ? (
                      <span className="size-2 rounded-full bg-amber-500 animate-pulse-soft" />
                    ) : null}
                  </div>
                  <p className="mt-2 text-xs font-medium leading-tight text-foreground">
                    {s.label}
                  </p>
                </div>
              );
            })}
          </div>

          {(isFailed || isRefunded) && (
            <div className="mt-4 flex items-center gap-3 rounded-xl border border-rose-200 bg-rose-50/80 px-4 py-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
              {isRefunded ? (
                <RotateCcw className="size-4 shrink-0" />
              ) : (
                <XCircle className="size-4 shrink-0" />
              )}
              <span>
                {isRefunded
                  ? "Compensation path executed: REFUNDING → REFUNDED. Payment returned and stock released."
                  : "Compensation path executed: RELEASING → EXPIRED. Inventory safely returned to Postgres + Redis."}
              </span>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="mt-7 grid grid-cols-1 gap-7 lg:grid-cols-3">
        {/* Left: Payment Action or Outcome */}
        <div className="space-y-6 lg:col-span-2">
          {order.status === "PENDING" ? (
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <CreditCard className="size-4" />
                    Razorpay Test Mode Checkout
                  </CardTitle>
                  <Badge variant="mono">HMAC-SHA256 webhook</Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  Simulate the payment webhook below to watch the saga commit inventory or run
                  compensation paths.
                </p>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center justify-between rounded-xl border border-border bg-muted/30 p-4">
                  <div>
                    <p className="text-xs text-muted-foreground">Amount due</p>
                    <p className="font-mono text-2xl font-semibold text-foreground">
                      {formatPaise(order.totalPaise)}
                    </p>
                  </div>
                  <div className="text-right font-mono text-[11px] text-muted-foreground">
                    <p>razorpay_order</p>
                    <p className="text-foreground">{order.razorpayOrderId}</p>
                  </div>
                </div>

                <Button
                  size="xl"
                  variant="emerald"
                  className="w-full"
                  disabled={processing !== null}
                  onClick={() => runOutcome("SUCCESS")}
                >
                  {processing === "SUCCESS" ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <>
                      <Lock className="size-4" />
                      Pay {formatPaise(order.totalPaise)} (Simulate Success)
                    </>
                  )}
                </Button>

                <div className="pt-2">
                  <p className="mb-2.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Test Saga Failure &amp; Compensation Paths
                  </p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={processing !== null}
                      onClick={() => runOutcome("FAIL")}
                    >
                      <XCircle className="size-3.5 text-rose-500" />
                      Payment failed
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={processing !== null}
                      onClick={() => runOutcome("EXPIRE")}
                    >
                      <Clock className="size-3.5 text-amber-500" />
                      Hold timeout
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={processing !== null}
                      onClick={() => runOutcome("REFUND_RACE")}
                    >
                      <AlertTriangle className="size-3.5 text-sky-500" />
                      Late webhook refund
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ) : isConfirmed ? (
            <Card className="border-emerald-200/80 bg-emerald-50/40 dark:border-emerald-500/30 dark:bg-emerald-500/5">
              <CardContent className="flex flex-col items-start gap-5 p-7 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="size-4" />
                    Ed25519 QR tickets issued
                  </div>
                  <h2 className="text-xl font-semibold tracking-tight">
                    You&apos;re going to {order.eventTitle}
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    {formatEventDate(order.eventStartsAt)} · Ready for online or offline gate scan.
                  </p>
                </div>
                <Button size="lg" asChild className="shrink-0">
                  <Link href="/tickets">
                    <Ticket className="size-4" />
                    Open QR wallet
                    <ArrowRight className="size-4" />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="flex flex-col items-start gap-4 p-7 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-lg font-semibold tracking-tight">
                    Need to try booking again?
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Your reserved stock has already been released cleanly back to inventory.
                  </p>
                </div>
                <Button variant="outline" asChild>
                  <Link href={`/events/${order.eventId}`}>Back to event</Link>
                </Button>
              </CardContent>
            </Card>
          )}

          {/* Event Timeline */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Saga execution log</CardTitle>
            </CardHeader>
            <CardContent className="pt-2">
              <ol className="relative space-y-4 border-l border-border pl-5">
                {order.timeline.map((entry, idx) => (
                  <li key={`${entry.step}-${idx}`} className="relative">
                    <span className="absolute -left-[25px] top-1 size-2.5 rounded-full border-2 border-card bg-foreground" />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-medium text-foreground">{entry.label}</p>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {new Date(entry.timestamp).toLocaleTimeString("en-IN", {
                          hour: "2-digit",
                          minute: "2-digit",
                          second: "2-digit",
                        })}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">{entry.detail}</p>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>

        {/* Right: Order Breakdown */}
        <aside className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Items</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {order.items.map((item) => (
                <div key={item.id} className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">
                    {item.qty} × {item.tierName}
                  </span>
                  <span className="font-mono font-medium">
                    {formatPaise(item.qty * item.unitPricePaise)}
                  </span>
                </div>
              ))}
              <Separator />
              <div className="flex items-baseline justify-between">
                <span className="text-sm font-semibold">Total paid</span>
                <span className="font-mono text-lg font-semibold">
                  {formatPaise(order.totalPaise)}
                </span>
              </div>

              <div className="mt-3 space-y-2 rounded-xl border border-border/70 bg-muted/30 p-3.5 text-[11px] text-muted-foreground">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="size-3.5 text-emerald-500" />
                  <span>Stored in integer paise ({order.totalPaise})</span>
                </div>
                {order.queueToken && (
                  <p className="truncate font-mono text-[10px]">
                    queue: {order.queueToken}
                  </p>
                )}
                {order.razorpayPaymentId && (
                  <p className="truncate font-mono text-[10px]">
                    pay_id: {order.razorpayPaymentId}
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}
