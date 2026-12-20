import Link from "next/link";
import { ShieldCheck, Ticket } from "lucide-react";

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-border/70 bg-card/50">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <div className="flex size-6 items-center justify-center rounded-lg bg-foreground text-background">
              <Ticket className="size-3.5" />
            </div>
            <span className="text-sm font-semibold tracking-tight">passflow</span>
            <span className="text-xs text-muted-foreground">· Distributed Ticket Engine</span>
          </div>
          <p className="text-xs text-muted-foreground">
            Zero-oversell reservations, orchestrated sagas, transactional outbox &amp; Ed25519 QR check-in.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-5 text-xs text-muted-foreground">
          <Link href="/" className="transition-colors hover:text-foreground">
            Events
          </Link>
          <Link href="/tickets" className="transition-colors hover:text-foreground">
            My Tickets
          </Link>
          <Link href="/scan" className="transition-colors hover:text-foreground">
            Scanner PWA
          </Link>
          <Link href="/admin" className="transition-colors hover:text-foreground">
            Live Console
          </Link>
          <span className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-1 font-mono text-[10px]">
            <ShieldCheck className="size-3 text-emerald-500" />
            Ed25519 · INR Paise
          </span>
        </div>
      </div>
    </footer>
  );
}
