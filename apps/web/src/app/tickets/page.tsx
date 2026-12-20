"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Calendar,
  CheckCircle2,
  Copy,
  MapPin,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Ticket as TicketIcon,
} from "lucide-react";
import { QrCanvas } from "@/components/qr-canvas";
import { apiRequest, DEMO_FALLBACK_ENABLED } from "@/lib/api-client";
import { demoStore } from "@/lib/demo-store";
import type { Ticket } from "@/lib/types";
import { cn, formatEventDate, formatEventTime } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export default function TicketsWalletPage() {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<Ticket | null>(null);
  const [transferTarget, setTransferTarget] = useState<Ticket | null>(null);
  const [recipientEmail, setRecipientEmail] = useState("");
  const [rotatingMode, setRotatingMode] = useState(false);
  const [totpTick, setTotpTick] = useState(30);
  const [totpSuffix, setTotpSuffix] = useState("482910");

  const { data: tickets = [] } = useQuery<Ticket[]>({
    queryKey: ["tickets"],
    queryFn: async () => {
      try {
        const res = await apiRequest<{ data: Ticket[] }>("/tickets");
        return res.data;
      } catch {
        return DEMO_FALLBACK_ENABLED ? demoStore.getTickets() : [];
      }
    },
  });

  useEffect(() => {
    if (!rotatingMode || !selected) return;
    const timer = setInterval(() => {
      setTotpTick((prev) => {
        if (prev <= 1) {
          setTotpSuffix(String(Math.floor(100000 + Math.random() * 900000)));
          return 30;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [rotatingMode, selected]);

  const activeTickets = tickets.filter((t) => t.status === "VALID");
  const pastTickets = tickets.filter((t) => t.status !== "VALID");

  const handleCopy = (text: string, label: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    toast.success(`${label} copied`);
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferTarget || !recipientEmail.trim()) return;
    const email = recipientEmail.trim();
    try {
      let updated: Ticket;
      try {
        const res = await apiRequest<{ data: Ticket }>(`/tickets/${transferTarget.id}/transfer`, {
          method: "POST",
          body: JSON.stringify({ recipientEmail: email }),
        });
        updated = res.data;
      } catch (err) {
        if (!DEMO_FALLBACK_ENABLED) throw err;
        updated = demoStore.transferTicket(transferTarget.id, email);
      }
      await queryClient.invalidateQueries({ queryKey: ["tickets"] });
      toast.success(
        `Ticket transferred to ${email}. Version bumped to v${updated.version} — previous QR invalidated.`
      );
      setTransferTarget(null);
      setRecipientEmail("");
      setSelected(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Transfer failed");
    }
  };

  const renderTicketCard = (t: Ticket) => (
    <Card
      key={t.id}
      className={cn(
        "group relative overflow-hidden transition-all duration-200 hover:border-foreground/30 hover:shadow-sm",
        t.status !== "VALID" && "opacity-75"
      )}
    >
      {/* Ticket scalloped side notches */}
      <div className="ticket-notch-left hidden sm:block" />
      <div className="ticket-notch-right hidden sm:block" />

      <div className="flex flex-col sm:flex-row">
        {/* Main stub */}
        <div className="flex flex-1 flex-col justify-between p-6">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={t.status === "VALID" ? "success" : "outline"}>
                {t.status === "VALID" && <span className="size-1.5 rounded-full bg-emerald-500" />}
                {t.status}
              </Badge>
              <Badge variant="mono">v{t.version}</Badge>
              <span className="font-mono text-[11px] text-muted-foreground">{t.id}</span>
            </div>

            <h3 className="mt-3 text-xl font-semibold tracking-tight text-foreground">
              {t.eventTitle}
            </h3>
            <p className="mt-0.5 text-sm font-medium text-muted-foreground">{t.tierName}</p>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Calendar className="size-3.5" />
              {formatEventDate(t.eventStartsAt)} · {formatEventTime(t.eventStartsAt)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="size-3.5" />
              {t.eventVenue}, {t.eventCity}
            </span>
          </div>

          {t.admittedGate && (
            <p className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="size-3.5" />
              Admitted at {t.admittedGate}
            </p>
          )}
        </div>

        {/* Dashed perforation divider */}
        <div className="border-t border-dashed border-border sm:w-px sm:border-l sm:border-t-0" />

        {/* Action stub */}
        <div className="flex flex-row items-center justify-between gap-3 bg-muted/25 p-5 sm:w-52 sm:flex-col sm:justify-center sm:p-6">
          <Button
            className="flex-1 sm:w-full sm:flex-none"
            variant={t.status === "VALID" ? "default" : "outline"}
            onClick={() => {
              setRotatingMode(false);
              setSelected(t);
            }}
          >
            <QrCode className="size-4" />
            {t.status === "VALID" ? "Show QR" : "View stub"}
          </Button>
          {t.status === "VALID" && (
            <Button
              variant="outline"
              size="sm"
              className="sm:w-full"
              onClick={() => setTransferTarget(t)}
            >
              <Send className="size-3.5" />
              Transfer
            </Button>
          )}
        </div>
      </div>
    </Card>
  );

  const displayedQrValue = selected
    ? rotatingMode
      ? `${selected.signedPayload}.${totpSuffix}`
      : selected.signedPayload
    : "";

  return (
    <div className="mx-auto max-w-4xl px-4 pb-20 pt-10 sm:px-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">My Tickets</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Cryptographically signed with Ed25519 — verifiable offline at every gate.
          </p>
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link href="/scan">
            <QrCode className="size-3.5" />
            Test in scanner
          </Link>
        </Button>
      </div>

      <Tabs defaultValue="active" className="mt-8">
        <TabsList>
          <TabsTrigger value="active">Active ({activeTickets.length})</TabsTrigger>
          <TabsTrigger value="past">Used / Past ({pastTickets.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="active" className="space-y-4">
          {activeTickets.length === 0 ? (
            <Card className="flex flex-col items-center justify-center border-dashed py-20 text-center">
              <TicketIcon className="size-8 text-muted-foreground/60" />
              <h2 className="mt-3 text-base font-semibold">No active tickets</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Book an event to receive your signed QR pass here.
              </p>
              <Button className="mt-5" asChild>
                <Link href="/">Browse events</Link>
              </Button>
            </Card>
          ) : (
            activeTickets.map(renderTicketCard)
          )}
        </TabsContent>

        <TabsContent value="past" className="space-y-4">
          {pastTickets.length === 0 ? (
            <Card className="py-16 text-center text-sm text-muted-foreground">
              No previously admitted or refunded tickets.
            </Card>
          ) : (
            pastTickets.map(renderTicketCard)
          )}
        </TabsContent>
      </Tabs>

      {/* Signed QR Modal */}
      <Dialog open={!!selected} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="max-w-sm">
          {selected && (
            <>
              <DialogHeader className="text-center sm:text-center">
                <div className="mx-auto mb-1 flex items-center gap-2">
                  <Badge variant={selected.status === "VALID" ? "success" : "outline"}>
                    {selected.status}
                  </Badge>
                  <Badge variant="mono">v{selected.version}</Badge>
                </div>
                <DialogTitle>{selected.eventTitle}</DialogTitle>
                <DialogDescription>
                  {selected.tierName} · {selected.eventVenue}
                </DialogDescription>
              </DialogHeader>

              <div className="flex flex-col items-center gap-4 py-2">
                <QrCanvas value={displayedQrValue} size={210} />

                <div className="flex w-full items-center justify-between rounded-xl border border-border bg-muted/40 px-3.5 py-2.5">
                  <div className="space-y-0.5">
                    <p className="text-xs font-medium">Rotating QR (online)</p>
                    <p className="text-[10px] text-muted-foreground">
                      {rotatingMode ? `Refreshes in ${totpTick}s` : "Static Ed25519 (offline-safe)"}
                    </p>
                  </div>
                  <Switch checked={rotatingMode} onCheckedChange={setRotatingMode} />
                </div>

                {rotatingMode && (
                  <div className="flex items-center gap-1.5 font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                    <RefreshCw className="size-3 animate-spin" style={{ animationDuration: "6s" }} />
                    TOTP token: {totpSuffix}
                  </div>
                )}

                <div className="w-full space-y-2 rounded-xl border border-border bg-background p-3 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1 font-medium text-foreground">
                      <ShieldCheck className="size-3.5 text-emerald-500" />
                      Ed25519 signature
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(selected.id, "Ticket ID")}
                      className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <Copy className="size-3" />
                      Copy ID
                    </button>
                  </div>
                  <p className="truncate font-mono text-[10px] text-muted-foreground">
                    {selected.qrSignature}
                  </p>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Transfer Ticket Dialog */}
      <Dialog
        open={!!transferTarget}
        onOpenChange={(open) => !open && setTransferTarget(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Transfer ticket</DialogTitle>
            <DialogDescription>
              Transferring bumps the ticket <code className="font-mono text-xs">version</code>{" "}
              from v{transferTarget?.version} to v{(transferTarget?.version ?? 0) + 1}, instantly
              invalidating any previous QR screenshot.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleTransfer} className="space-y-4 pt-2">
            <div className="space-y-1.5">
              <Label htmlFor="recipient">Recipient email</Label>
              <Input
                id="recipient"
                type="email"
                placeholder="friend@domain.com"
                value={recipientEmail}
                onChange={(e) => setRecipientEmail(e.target.value)}
                required
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setTransferTarget(null)}
              >
                Cancel
              </Button>
              <Button type="submit">
                <Send className="size-3.5" />
                Transfer &amp; rotate QR
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
