"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, CheckCircle2, Radio, ShieldCheck, Users } from "lucide-react";
import { apiRequest, DEMO_FALLBACK_ENABLED, GATEWAY_URL } from "@/lib/api-client";
import { getAccessToken } from "@/lib/auth-cookies";
import { demoStore } from "@/lib/demo-store";
import type { EventItem } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";

const START_POS = 42;

export default function WaitingRoomPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [position, setPosition] = useState(START_POS);
  const [queueToken, setQueueToken] = useState<string | null>(null);
  const [connected, setConnected] = useState(true);

  const { data: event } = useQuery<EventItem | undefined>({
    queryKey: ["event", id],
    queryFn: async () => {
      try {
        const res = await apiRequest<{ data: EventItem }>(`/events/${id}`, { skipAuth: true });
        return res.data;
      } catch {
        return DEMO_FALLBACK_ENABLED ? demoStore.getEvent(id) : undefined;
      }
    },
  });

  // Live SSE queue stream against orders service, with automatic fallback simulation
  useEffect(() => {
    let active = true;
    let fallbackTimer: ReturnType<typeof setInterval> | null = null;
    const controller = new AbortController();

    const startFallback = () => {
      if (!active || !DEMO_FALLBACK_ENABLED) return;
      setConnected(true);
      fallbackTimer = setInterval(() => {
        setPosition((prev) => {
          if (prev <= 1) {
            if (fallbackTimer) clearInterval(fallbackTimer);
            const issued = `qt_${id.slice(0, 6)}_${Math.random().toString(36).slice(2, 8)}`;
            setQueueToken(issued);
            return 0;
          }
          const drop = prev > 20 ? 7 : prev > 8 ? 4 : 2;
          return Math.max(0, prev - drop);
        });
      }, 950);
    };

    const connectLiveSse = async () => {
      const token = getAccessToken();
      if (!token) {
        startFallback();
        return;
      }

      try {
        await apiRequest("/queue/join", {
          method: "POST",
          body: JSON.stringify({ eventId: id }),
        });

        const res = await fetch(`${GATEWAY_URL}/queue/status?eventId=${encodeURIComponent(id)}`, {
          headers: { Authorization: `Bearer ${token}`, Accept: "text/event-stream" },
          credentials: "include",
          signal: controller.signal,
        });

        if (!res.ok || !res.body) {
          startFallback();
          return;
        }

        setConnected(true);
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
            const evt = JSON.parse(line.slice(6)) as {
              status: string;
              position: number;
              queueToken?: string;
            };
            setPosition(evt.position);
            if (evt.status === "ADMITTED" && evt.queueToken) {
              setQueueToken(evt.queueToken);
              return;
            }
          }
        }
      } catch {
        if (active) startFallback();
      }
    };

    void connectLiveSse();

    return () => {
      active = false;
      controller.abort();
      if (fallbackTimer) clearInterval(fallbackTimer);
    };
  }, [id]);

  const progressPct = Math.round(((START_POS - position) / START_POS) * 100);
  const etaSeconds = Math.max(0, Math.ceil(position / 5));

  return (
    <div className="mx-auto flex min-h-[calc(100vh-10rem)] max-w-2xl flex-col justify-center px-4 py-12 sm:px-6">
      <Link
        href={`/events/${id}`}
        className="mb-6 inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" />
        Back to event
      </Link>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-border bg-muted/40 px-6 py-3.5">
          <div className="flex items-center gap-2 text-xs font-medium">
            <Radio
              className={`size-3.5 ${connected ? "text-emerald-500 animate-pulse-soft" : "text-muted-foreground"}`}
            />
            <span className="font-mono">
              {queueToken ? "token:issued" : "sse://queue/status · live"}
            </span>
          </div>
          <Badge variant={queueToken ? "success" : "warning"}>
            {queueToken ? "Admitted" : "In queue"}
          </Badge>
        </div>

        <CardContent className="space-y-8 p-8 text-center sm:p-10">
          {queueToken ? (
            <>
              <div className="mx-auto flex size-16 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="size-8" />
              </div>
              <div className="space-y-2">
                <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                  You&apos;re in — proceed to checkout
                </h1>
                <p className="mx-auto max-w-md text-sm text-muted-foreground">
                  A short-lived signed queue token has been issued for{" "}
                  <strong className="font-medium text-foreground">
                    {event?.title ?? "this event"}
                  </strong>
                  . Select your tiers before it expires.
                </p>
              </div>
              <div className="mx-auto max-w-sm rounded-xl border border-border bg-muted/40 px-4 py-2.5 font-mono text-xs text-muted-foreground">
                x-queue-token: <span className="text-foreground">{queueToken}</span>
              </div>
              <Button
                size="xl"
                variant="emerald"
                className="w-full sm:w-auto"
                onClick={() => router.push(`/events/${id}?queueToken=${queueToken}`)}
              >
                Select tickets now
                <ArrowRight className="size-4" />
              </Button>
            </>
          ) : (
            <>
              <div className="space-y-2">
                <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">
                  {event?.title ?? "Waiting Room"}
                </p>
                <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                  You&apos;re in the virtual waiting room
                </h1>
                <p className="mx-auto max-w-md text-sm text-muted-foreground">
                  Don&apos;t refresh — we admit batches continuously via Redis sorted sets ordered
                  by join timestamp.
                </p>
              </div>

              <div className="py-2">
                <span className="block text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Position in line
                </span>
                <span className="mt-1 block font-mono text-6xl font-semibold tracking-tighter text-foreground sm:text-7xl">
                  #{position}
                </span>
              </div>

              <div className="mx-auto max-w-md space-y-2">
                <Progress
                  value={progressPct}
                  className="h-2"
                  indicatorClassName="bg-emerald-500"
                />
                <div className="flex items-center justify-between font-mono text-[11px] text-muted-foreground">
                  <span>{progressPct}% through queue</span>
                  <span>~{etaSeconds}s remaining</span>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 pt-2 text-left sm:grid-cols-2">
                <div className="flex items-start gap-2.5 rounded-xl border border-border bg-background p-3.5">
                  <Users className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <div>
                    <p className="text-xs font-medium">Fair FIFO admission</p>
                    <p className="text-[11px] text-muted-foreground">
                      Score = server join time in Redis ZSET
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5 rounded-xl border border-border bg-background p-3.5">
                  <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-500" />
                  <div>
                    <p className="text-xs font-medium">Gateway enforced</p>
                    <p className="text-[11px] text-muted-foreground">
                      POST /orders requires signed token
                    </p>
                  </div>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
