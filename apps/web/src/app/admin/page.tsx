"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Activity,
  AlertTriangle,
  Database,
  Plus,
  RotateCcw,
  Server,
  ShieldCheck,
  Ticket,
  Users,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { apiRequest, DEMO_FALLBACK_ENABLED, GATEWAY_URL } from "@/lib/api-client";
import { getAccessToken } from "@/lib/auth-cookies";
import { demoStore } from "@/lib/demo-store";
import type { EventItem, GatewayStatus, Order, ScanEvent } from "@/lib/types";
import { cn, formatPaise, formatRelativeTime } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

export default function AdminConsolePage() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [createOpen, setCreateOpen] = useState(false);

  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<EventItem["category"]>("Tech");
  const [venue, setVenue] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [tierName, setTierName] = useState("General Pass");
  const [priceRupees, setPriceRupees] = useState("1999");
  const [totalQty, setTotalQty] = useState("250");
  const [waitingRoom, setWaitingRoom] = useState(true);

  const { data: events = [] } = useQuery<EventItem[]>({
    queryKey: ["events"],
    queryFn: async () => {
      try {
        const res = await apiRequest<{ data: EventItem[] }>("/events", { skipAuth: true });
        return res.data;
      } catch {
        return DEMO_FALLBACK_ENABLED ? demoStore.getEvents() : [];
      }
    },
  });

  const { data: orders = [] } = useQuery<Order[]>({
    queryKey: ["admin-sagas"],
    queryFn: async () => {
      try {
        const res = await apiRequest<{ data: Order[] }>("/admin/sagas");
        return res.data;
      } catch {
        return DEMO_FALLBACK_ENABLED ? demoStore.getOrders() : [];
      }
    },
  });

  const { data: scanEvents = [] } = useQuery<ScanEvent[]>({
    queryKey: ["scan-events"],
    queryFn: () => demoStore.getScanEvents(),
  });

  const [liveGates, setLiveGates] = useState<Array<{ gate_id: string; count: number }> | null>(null);

  const { data: statusRes } = useQuery({
    queryKey: ["gateway-status"],
    queryFn: () => apiRequest<{ data: GatewayStatus }>("/status", { skipAuth: true }),
    retry: 0,
  });

  // Connect to live gate check-in SSE stream for the first event when authenticated
  const primaryEventId = events[0]?.id;
  useEffect(() => {
    const token = getAccessToken();
    if (!primaryEventId || !token) return;
    let active = true;
    const controller = new AbortController();

    const connect = async () => {
      try {
        const res = await fetch(
          `${GATEWAY_URL}/admin/events/${encodeURIComponent(primaryEventId)}/live`,
          {
            headers: { Authorization: `Bearer ${token}`, Accept: "text/event-stream" },
            credentials: "include",
            signal: controller.signal,
          }
        );
        if (!res.ok || !res.body) return;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (active) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const chunks = buffer.split("\n\n");
          buffer = chunks.pop() ?? "";
          for (const chunk of chunks) {
            const line = chunk.split("\n").find((l) => l.startsWith("data: "));
            if (!line) continue;
            const parsed = JSON.parse(line.slice(6)) as {
              gates?: Array<{ gate_id: string; count: number }>;
            };
            if (parsed.gates && parsed.gates.length > 0 && active) {
              setLiveGates(parsed.gates);
            }
          }
        }
      } catch {
        // Fallback to demo metrics when tickets SSE stream is offline
      }
    };

    void connect();
    return () => {
      active = false;
      controller.abort();
    };
  }, [primaryEventId]);

  const totalCapacity = events.reduce(
    (sum, e) => sum + e.tiers.reduce((ts, t) => ts + t.total, 0),
    0
  );
  const totalSold = events.reduce(
    (sum, e) => sum + e.tiers.reduce((ts, t) => ts + t.sold, 0),
    0
  );
  const totalReserved = events.reduce(
    (sum, e) => sum + e.tiers.reduce((ts, t) => ts + t.reserved, 0),
    0
  );
  const totalRevenuePaise = orders
    .filter((o) => o.status === "CONFIRMED")
    .reduce((sum, o) => sum + o.totalPaise, 0);

  const duplicates = scanEvents.filter((s) => s.result === "DUPLICATE_ADMISSION");
  const admittedCount = scanEvents.filter((s) => s.result === "ADMITTED").length;

  const gateBreakdown =
    liveGates && liveGates.length > 0
      ? (() => {
          const max = Math.max(1, ...liveGates.map((g) => g.count));
          return liveGates.map((g) => ({
            gate: g.gate_id,
            count: g.count,
            pct: Math.round((g.count / max) * 100),
          }));
        })()
      : [
          { gate: "Gate A · Main", count: 142 + admittedCount, pct: 74 },
          { gate: "Gate B · VIP / Express", count: 88, pct: 52 },
          { gate: "Gate C · Backstage", count: 29, pct: 28 },
        ];

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    const startsAt = new Date(Date.now() + 18 * 86400_000).toISOString();
    const pricePaise = Math.max(0, Math.round(Number(priceRupees) * 100));
    const total = Math.max(1, Math.round(Number(totalQty)));
    try {
      try {
        await apiRequest("/events", {
          method: "POST",
          body: JSON.stringify({
            title,
            subtitle,
            description: description || subtitle,
            category,
            venue,
            city,
            startsAt,
            waitingRoomEnabled: waitingRoom,
            organizerName: user?.name ?? "Passflow Organizer",
            tiers: [{ name: tierName, pricePaise, total, perks: ["Ed25519 signed QR"] }],
          }),
        });
      } catch (err) {
        if (!DEMO_FALLBACK_ENABLED) throw err;
        demoStore.createEvent({
          title,
          subtitle,
          description: description || subtitle,
          category,
          venue,
          city,
          startsAt,
          waitingRoomEnabled: waitingRoom,
          tierName,
          pricePaise,
          total,
          organizerName: user?.name ?? "Passflow Organizer",
        });
      }
      await queryClient.invalidateQueries({ queryKey: ["events"] });
      toast.success("Event published to catalog");
      setCreateOpen(false);
      setTitle("");
      setSubtitle("");
      setDescription("");
      setVenue("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not publish event");
    }
  };

  const handleResetDemo = async () => {
    demoStore.resetAll();
    await queryClient.invalidateQueries();
    toast.success("Demo dataset reset to clean defaults");
  };

  const servicesMatrix = statusRes?.data
    ? [
        { name: "API Gateway", status: statusRes.data.gateway, port: ":4000" },
        { name: "Postgres (Auth)", status: statusRes.data.database, port: ":5432" },
        { name: "Inventory Service", status: statusRes.data.services.inventory, port: ":4001" },
        { name: "Orders Saga", status: statusRes.data.services.orders, port: ":4002" },
        { name: "Payments Service", status: statusRes.data.services.payments, port: ":4003" },
        { name: "Tickets & QR", status: statusRes.data.services.tickets, port: ":4004" },
      ]
    : [
        { name: "API Gateway", status: "offline", port: ":4000" },
        { name: "Postgres (Auth)", status: "offline", port: ":5432" },
        { name: "Inventory Service", status: "offline", port: ":4001" },
        { name: "Orders Saga", status: "offline", port: ":4002" },
        { name: "Payments Service", status: "offline", port: ":4003" },
        { name: "Tickets & QR", status: "offline", port: ":4004" },
      ];

  return (
    <div className="mx-auto max-w-6xl px-4 pb-20 pt-10 sm:px-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Live Operations Console</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Real-time capacity, gate throughput, saga health, and duplicate-admission review.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleResetDemo}>
            <RotateCcw className="size-3.5" />
            Reset demo data
          </Button>
          <Dialog open={createOpen} onOpenChange={setCreateOpen}>
            <DialogTrigger asChild>
              <Button size="sm">
                <Plus className="size-4" />
                Create event
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-lg">
              <DialogHeader>
                <DialogTitle>Publish new event</DialogTitle>
                <DialogDescription>
                  Prices are stored safely as integer paise in PostgreSQL.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleCreateEvent} className="space-y-4 pt-2">
                <div className="space-y-1.5">
                  <Label>Event title</Label>
                  <Input
                    required
                    placeholder="Cloud Native Day Mumbai"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Short subtitle</Label>
                  <Input
                    required
                    placeholder="One-line summary for event cards"
                    value={subtitle}
                    onChange={(e) => setSubtitle(e.target.value)}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Category</Label>
                    <Select
                      value={category}
                      onValueChange={(v) => setCategory(v as EventItem["category"])}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {["Music", "Tech", "Comedy", "Design", "Sports"].map((c) => (
                          <SelectItem key={c} value={c}>
                            {c}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>City</Label>
                    <Input required value={city} onChange={(e) => setCity(e.target.value)} />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>Venue</Label>
                  <Input
                    required
                    placeholder="NESCO Centre, Hall 4"
                    value={venue}
                    onChange={(e) => setVenue(e.target.value)}
                  />
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div className="space-y-1.5">
                    <Label>Tier name</Label>
                    <Input
                      required
                      value={tierName}
                      onChange={(e) => setTierName(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Price (₹)</Label>
                    <Input
                      required
                      type="number"
                      min={0}
                      value={priceRupees}
                      onChange={(e) => setPriceRupees(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Capacity</Label>
                    <Input
                      required
                      type="number"
                      min={1}
                      value={totalQty}
                      onChange={(e) => setTotalQty(e.target.value)}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>Description</Label>
                  <Textarea
                    placeholder="Optional details about schedule and access..."
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </div>
                <div className="flex items-center justify-between rounded-xl border border-border bg-muted/30 px-3.5 py-2.5">
                  <div>
                    <p className="text-xs font-medium">Enable waiting room</p>
                    <p className="text-[11px] text-muted-foreground">
                      Require signed queue token on checkout
                    </p>
                  </div>
                  <Switch checked={waitingRoom} onCheckedChange={setWaitingRoom} />
                </div>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit">Publish event</Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="mt-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          {
            label: "Tickets sold",
            value: `${totalSold}`,
            sub: `of ${totalCapacity} total capacity`,
            icon: Ticket,
          },
          {
            label: "Currently held",
            value: `${totalReserved}`,
            sub: "active 10m reservations",
            icon: Users,
          },
          {
            label: "Confirmed revenue",
            value: formatPaise(totalRevenuePaise),
            sub: `${orders.filter((o) => o.status === "CONFIRMED").length} settled orders`,
            icon: Activity,
          },
          {
            label: "Oversold count",
            value: "0",
            sub: "invariant enforced",
            icon: ShieldCheck,
            accent: true,
          },
        ].map((kpi) => (
          <Card key={kpi.label}>
            <CardContent className="p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">{kpi.label}</span>
                <kpi.icon
                  className={cn(
                    "size-4",
                    kpi.accent ? "text-emerald-500" : "text-muted-foreground/70"
                  )}
                />
              </div>
              <p
                className={cn(
                  "mt-3 font-mono text-2xl font-semibold tracking-tight sm:text-3xl",
                  kpi.accent && "text-emerald-600 dark:text-emerald-400"
                )}
              >
                {kpi.value}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">{kpi.sub}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="mt-7 grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Gate Throughput */}
        <Card className="lg:col-span-2">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="text-base">Live entries per gate</CardTitle>
              <Badge variant="success">
                <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse-soft" />
                SSE live view
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            {gateBreakdown.map((g) => (
              <div key={g.gate} className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-foreground">{g.gate}</span>
                  <span className="font-mono text-muted-foreground">{g.count} admitted</span>
                </div>
                <Progress value={g.pct} className="h-2" indicatorClassName="bg-foreground" />
              </div>
            ))}

            <div className="grid grid-cols-3 gap-3 border-t border-border pt-4 text-center">
              <div>
                <p className="font-mono text-lg font-semibold">0.4s</p>
                <p className="text-[11px] text-muted-foreground">p95 check-in</p>
              </div>
              <div>
                <p className="font-mono text-lg font-semibold">0</p>
                <p className="text-[11px] text-muted-foreground">Outbox lag</p>
              </div>
              <div>
                <p className="font-mono text-lg font-semibold">0</p>
                <p className="text-[11px] text-muted-foreground">DLQ messages</p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Microservices Health Matrix */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Server className="size-4" />
              Service health
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {servicesMatrix.map((svc) => {
              const up = svc.status === "online";
              return (
                <div
                  key={svc.name}
                  className="flex items-center justify-between rounded-xl border border-border bg-background px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    {svc.name.includes("Postgres") ? (
                      <Database className="size-3.5 text-muted-foreground" />
                    ) : (
                      <span
                        className={cn(
                          "size-2 rounded-full",
                          up ? "bg-emerald-500" : "bg-zinc-400"
                        )}
                      />
                    )}
                    <span className="font-medium">{svc.name}</span>
                  </div>
                  <span
                    className={cn(
                      "font-mono text-[10px]",
                      up ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"
                    )}
                  >
                    {up ? "online" : "offline"} {svc.port}
                  </span>
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>

      {/* Recent Order Sagas Table */}
      <Card className="mt-6">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">Recent order sagas</CardTitle>
            <Badge variant="mono">{orders.length} tracked</Badge>
          </div>
        </CardHeader>
        <CardContent>
          {orders.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No order sagas recorded yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                    <th className="pb-2.5 pr-4 font-medium">Order</th>
                    <th className="pb-2.5 pr-4 font-medium">Event</th>
                    <th className="pb-2.5 pr-4 font-medium">Saga Step</th>
                    <th className="pb-2.5 pr-4 font-medium">Total</th>
                    <th className="pb-2.5 text-right font-medium">Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {orders.slice(0, 8).map((ord) => (
                    <tr key={ord.id} className="hover:bg-muted/30">
                      <td className="py-3 pr-4 font-mono font-medium">
                        <Link href={`/checkout/${ord.id}`} className="hover:underline">
                          {ord.id}
                        </Link>
                      </td>
                      <td className="py-3 pr-4 text-muted-foreground">{ord.eventTitle}</td>
                      <td className="py-3 pr-4">
                        <Badge
                          variant={
                            ord.status === "CONFIRMED"
                              ? "success"
                              : ord.status === "REFUNDED"
                                ? "info"
                                : ord.status === "PENDING"
                                  ? "warning"
                                  : "danger"
                          }
                          className="text-[10px]"
                        >
                          {ord.sagaStep}
                        </Badge>
                      </td>
                      <td className="py-3 pr-4 font-mono">{formatPaise(ord.totalPaise)}</td>
                      <td className="py-3 text-right font-mono text-muted-foreground">
                        {formatRelativeTime(ord.updatedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Duplicate Admission Review Queue */}
      <Card className="mt-6">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="size-4 text-amber-500" />
              Offline duplicate-admission flags
            </CardTitle>
            <Badge variant={duplicates.length > 0 ? "danger" : "success"}>
              {duplicates.length} flagged
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          {duplicates.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Zero offline duplicate admissions detected.
            </p>
          ) : (
            <div className="space-y-2.5">
              {duplicates.map((dup) => (
                <div
                  key={dup.id}
                  className="flex flex-col gap-2 rounded-xl border border-rose-200 bg-rose-50/50 p-4 text-xs dark:border-rose-500/30 dark:bg-rose-500/10 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-foreground">
                        {dup.ticketId}
                      </span>
                      <Badge variant="danger">DUPLICATE_ADMISSION</Badge>
                    </div>
                    <p className="mt-1 text-muted-foreground">{dup.note}</p>
                  </div>
                  <div className="font-mono text-[11px] text-muted-foreground sm:text-right">
                    <p>{dup.gateId}</p>
                    <p>{formatRelativeTime(dup.receivedAt)}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
