# Passflow — Distributed Ticket-Booking Engine with Signed QR Check-In

A full-stack distributed ticketing platform built with **Next.js 15**, **Node.js**, **TypeScript**, **Express 5**, **Drizzle ORM**, **PostgreSQL 16**, **Redis 7**, and **Apache Kafka (KRaft mode)**.

Designed to demonstrate production distributed-systems patterns:
- **Zero-oversell inventory** via a two-layer **Redis Lua admission gate** + **PostgreSQL conditional updates & `CHECK` constraints** (`sold + reserved + available = total`).
- **Orchestrated order saga** with compensation (`FAILED`, `EXPIRED` + stock release, `REFUNDED` on late webhook race).
- **Transactional outbox & idempotent inbox** tables inside every service schema.
- **Request idempotency** via `Idempotency-Key` + SHA-256 request-hash check (`422` on payload mismatch).
- **Cryptographically signed QR tickets** (Ed25519 via `node:crypto`) with single-use check-in (`INSERT ... ON CONFLICT (ticket_id) DO NOTHING`).
- **Live camera QR scanner PWA** using `barcode-detector` (native API with automatic ZXing WASM fallback) and offline conflict detection design (`DUPLICATE_ADMISSION`).

---

## Architecture

```text
apps/web (Next.js 15 + Tailwind v4 + shadcn/ui + Scanner PWA at /scan)
                          │
                          ▼
            services/gateway (:4000)
   JWT Auth · Refresh Rotation · Rate Limiting · HMAC Proxy · SSE
     │            │              │              │
     ▼            ▼              ▼              ▼
inventory      orders         payments       tickets
 (:4001)       (:4002)        (:4003)        (:4004)
 Events,        Saga           Razorpay       Ed25519 QR,
 tiers, stock,  orchestrator,  raw-body HMAC  atomic check-in,
 Redis Lua,     idempotency,   webhooks,      transfer versioning,
 expiry sweeper queue SSE      dedupe/refunds manifest & sync
     │            │              │              │
     ▼            ▼              ▼              ▼
  +------------ Apache Kafka (KRaft) -------------+
  | inventory.commands/events  payment.commands/events
  | ticket.commands/events     order.events   + *.dlq
  +-----------------------------------------------+
     │            │              │              │
     ▼            ▼              ▼              ▼
 PostgreSQL    PostgreSQL     PostgreSQL     PostgreSQL
 (isolated DB per service — no cross-service table reads)

Infra (infra/docker-compose.yml): PostgreSQL 16 · Redis 7 · Apache Kafka 3.9 (KRaft)
```

---

## Repository Structure

```text
distributed-ticket-booking-system/
├── apps/
│   └── web/                  # Next.js 15 frontend + /scan QR Scanner PWA
├── packages/
│   ├── contracts/            # Shared Zod message envelopes, topics & payload schemas
│   ├── kafka/                # Apache Kafka producer/consumer wrapper, retry+jitter & DLQ
│   └── outbox/               # Reusable FOR UPDATE SKIP LOCKED transactional outbox relay
├── services/
│   ├── gateway/              # Auth (Drizzle + Postgres), sessions, rate limits, proxy (:4000)
│   ├── inventory/            # Events, tiers, Redis Lua gate, reservations & sweeper (:4001)
│   ├── orders/               # Saga orchestrator, idempotency keys, waiting room SSE (:4002)
│   ├── payments/             # Razorpay orders, raw-body HMAC webhook dedupe, refunds (:4003)
│   └── tickets/              # Ed25519 QR sign/verify, atomic admissions, sync, SSE (:4004)
├── infra/
│   ├── docker-compose.yml    # Postgres 16, Redis 7, Apache Kafka (KRaft)
│   └── init-dbs.sql          # Creates isolated DBs for all 5 services
├── docs/
│   └── Project_1_Ticket_Booking_Engine_Plan.md
├── pnpm-workspace.yaml
└── package.json              # Root scripts for all apps & services
```

---

## Frontend Routes (`apps/web`)

| Route | Purpose |
|---|---|
| `/` | Editorial event catalog with search, category & availability filters, and live stock bars |
| `/events/[id]` | Event details, tier inventory breakdown (`avail / held / sold / total`), quantity selector & checkout |
| `/events/[id]/queue` | Virtual waiting room with SSE position stream & signed `x-queue-token` issuance |
| `/checkout/[orderId]` | 10-minute reservation countdown, horizontal **Order Saga Visualizer**, execution log & Razorpay test triggers |
| `/orders` | Order history with saga status and idempotency keys |
| `/tickets` | Scalloped ticket-stub wallet, scannable QR modal, static/rotating QR toggle & transfer (bumps `version`) |
| `/scan` | Gate Scanner PWA with live camera QR decoding (`barcode-detector` / ZXing WASM), image upload scan, torch, camera flip, audio chimes, offline queue toggle & **Sync now** |
| `/admin` | Organizer/Admin console: KPIs, create event modal, entries per gate, service health matrix & duplicate-admission flags |
| `/login`, `/register` | Auth wired directly to `services/gateway` (`js-cookie` + automatic refresh rotation) + instant demo role buttons |

---

## Quick Start

### 1. Install dependencies
```powershell
pnpm install
```

### 2. Start infrastructure (PostgreSQL 16, Redis 7, Apache Kafka)
```powershell
pnpm infra:up
```

### 3. Configure environment files
Copy `.env.example` to `.env` in each service (and `.env.local` in `apps/web`):
- `services/gateway/.env`
- `services/inventory/.env`
- `services/orders/.env`
- `services/payments/.env`
- `services/tickets/.env`
- `apps/web/.env.local`

> **Important:** Set the exact same `INTERNAL_GATEWAY_SECRET` across all 5 backend services so gateway-signed headers and internal service callbacks verify properly. Set `REDIS_ENABLED=true` in `inventory` and `orders` for live Redis Lua admission control & sorted-set waiting rooms. Set `KAFKA_ENABLED=true` (`KAFKA_BROKERS=localhost:9092`) across `inventory`, `orders`, `payments`, and `tickets` to run the full **Apache Kafka** outbox relay and consumer topology (with automatic topic + `.dlq` creation). When `KAFKA_ENABLED=false`, services seamlessly fall back to signed internal HTTP callbacks.

### 4. Push Drizzle schemas & seed demo data
```powershell
pnpm db:push:all
pnpm db:seed:gateway
pnpm db:seed:inventory
```

### 5. Run in development (from the repo root)
```powershell
pnpm dev:gateway
pnpm dev:inventory
pnpm dev:orders
pnpm dev:payments
pnpm dev:tickets
pnpm dev:web
```
Open `http://localhost:3000`.

### 6. Build & start for production (from the repo root)
```powershell
pnpm build              # Builds all 5 services + Next.js web app
pnpm start:gateway
pnpm start:inventory
pnpm start:orders
pnpm start:payments
pnpm start:tickets
pnpm start:web
```

---

## Demo Accounts (after `pnpm db:seed:gateway`)

All seeded accounts use password: **`Password@123`**

| Role | Email | Default Portal |
|---|---|---|
| `customer` | `customer@passflow.dev` | `/` |
| `organizer` | `organizer@passflow.dev` | `/admin` |
| `gate_staff` | `gate@passflow.dev` | `/scan` |
| `admin` | `admin@passflow.dev` | `/admin` |

> When downstream microservices are offline, the frontend (`NEXT_PUBLIC_ENABLE_DEMO_FALLBACK=true`) automatically falls back to an interactive `localStorage` demo store so every screen remains explorable.

---

## Known Trade-offs & Limitations

- **Offline double admission (CAP trade-off):** Two gate scanners operating offline without connectivity can both admit the same ticket. Once reconnected, `/scanner/sync` resolves conflicts using each device's `clock_offset_ms` (earliest scan wins) and flags subsequent scans as **`DUPLICATE_ADMISSION`** for staff review.
- **Static vs. rotating QR:** Static Ed25519 QR codes work offline with only the public key on the scanner; rotating 30s TOTP tokens defeat screenshots in online mode but are not suitable for offline verification without per-ticket secrets.
- **Waiting rooms & rate limits:** Raise the cost of bots during on-sale spikes but do not eliminate them completely.
- **Single region:** Not yet multi-region deployed.

## Kafka Topics & Reliability

| Topic | Partition Key | Producer | Consumer |
|---|---|---|---|
| `inventory.commands` | `orderId` | `orders` | `inventory` (`CommitStock`, `ReleaseStock`) |
| `inventory.events` | `orderId` | `inventory` | `orders` (`ReservationExpired`, `StockReserved`, `StockCommitted`, `StockReleased`) |
| `payment.commands` | `orderId` | `orders` | `payments` (`CreatePaymentOrder`, `RefundPayment`) |
| `payment.events` | `orderId` | `payments` | `orders` (`PaymentCaptured`, `PaymentFailed`, `PaymentRefunded`) |
| `ticket.commands` | `orderId` | `orders` | `tickets` (`IssueTickets`) |
| `ticket.events` | `orderId` | `tickets` | `orders` (`TicketsIssued`) |
| `order.events` | `orderId` | `orders` | Analytics / notifications (`OrderCreated`, `OrderConfirmed`, `OrderFailed`) |
| `<topic>.dlq` | original key | Consumer retry handler | Dead-letter review after 3 retries (exp. backoff + jitter) |

Every service persists events into its own `outbox` table inside the same PostgreSQL transaction as its business write; `@passflow/outbox` polls with `FOR UPDATE SKIP LOCKED` and publishes to Kafka. Every consumer records `messageId` in its `inbox` table for idempotent, effectively-once processing.

- **Observability:** `pnpm obs:up` starts Prometheus (`:9090`), Grafana (`:3001`, `admin`/`admin`), and Jaeger (`:16686`). Every service exposes `/metrics`.
- **Tests & Fault Injection:** `pnpm test` runs Vitest contract/crypto/concurrency tests; `infra/k6/on-sale-load.js` runs k6 load spikes; `infra/scripts/replay-webhook.mjs` replays a signed Razorpay webhook 5× to verify deduplication.
- **Docs & ADRs:** See [docs/architecture.md](docs/architecture.md), [docs/openapi.yaml](docs/openapi.yaml), and `docs/adr/`.

## Planned Next Steps

- **Full offline PWA shell** (Service Worker app-shell caching, Dexie/IndexedDB manifest & scan queue, client-side `@noble/ed25519` verification).
- **Automated testing & fault injection** (Vitest concurrency tests, k6 load report, Toxiproxy failure scenarios).
- **Observability & notifications** (OpenTelemetry tracing, Prometheus/Grafana dashboards, email notification worker, Caddy HTTPS reverse proxy).

## Out of Scope

- Per-seat venue maps (quantity-based tiers only)
- Dynamic pricing, resale marketplace
- Real-money payments, KYC, GST invoicing
