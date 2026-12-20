"use client";

import React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Receipt } from "lucide-react";
import { apiRequest, DEMO_FALLBACK_ENABLED } from "@/lib/api-client";
import { demoStore } from "@/lib/demo-store";
import type { Order } from "@/lib/types";
import { formatEventDate, formatPaise, formatRelativeTime } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export default function OrdersPage() {
  const { data: orders = [] } = useQuery<Order[]>({
    queryKey: ["orders"],
    queryFn: async () => {
      try {
        const res = await apiRequest<{ data: Order[] }>("/orders");
        return res.data;
      } catch {
        return DEMO_FALLBACK_ENABLED ? demoStore.getOrders() : [];
      }
    },
  });

  return (
    <div className="mx-auto max-w-5xl px-4 pb-20 pt-10 sm:px-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Orders &amp; Sagas</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Track every reservation hold, webhook capture, and compensation path.
          </p>
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link href="/">Browse events</Link>
        </Button>
      </div>

      {orders.length === 0 ? (
        <Card className="mt-8 flex flex-col items-center justify-center border-dashed py-20 text-center">
          <Receipt className="size-8 text-muted-foreground/60" />
          <h2 className="mt-3 text-base font-semibold">No orders yet</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Reserve tickets from any event to see its live saga tracker here.
          </p>
          <Button className="mt-5" asChild>
            <Link href="/">Explore events</Link>
          </Button>
        </Card>
      ) : (
        <div className="mt-8 space-y-3">
          {orders.map((order) => (
            <Link
              key={order.id}
              href={`/checkout/${order.id}`}
              className="group flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 transition-all hover:border-foreground/30 hover:shadow-sm sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-muted-foreground">{order.id}</span>
                  <Badge
                    variant={
                      order.status === "CONFIRMED"
                        ? "success"
                        : order.status === "REFUNDED"
                          ? "info"
                          : order.status === "PENDING"
                            ? "warning"
                            : "danger"
                    }
                  >
                    {order.sagaStep}
                  </Badge>
                  <span className="text-[11px] text-muted-foreground">
                    · {formatRelativeTime(order.createdAt)}
                  </span>
                </div>
                <h2 className="truncate text-base font-semibold tracking-tight text-foreground">
                  {order.eventTitle}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {order.items.map((i) => `${i.qty}× ${i.tierName}`).join(", ")} ·{" "}
                  {formatEventDate(order.eventStartsAt)}
                </p>
              </div>

              <div className="flex items-center justify-between gap-5 sm:justify-end">
                <div className="text-left sm:text-right">
                  <span className="block font-mono text-lg font-semibold text-foreground">
                    {formatPaise(order.totalPaise)}
                  </span>
                  <span className="block font-mono text-[10px] text-muted-foreground">
                    {order.idempotencyKey.slice(0, 14)}…
                  </span>
                </div>
                <ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
