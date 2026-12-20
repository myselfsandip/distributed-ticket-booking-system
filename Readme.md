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

### System Overview

```mermaid
flowchart TD
    Web["Next.js Web App + Scanner PWA (/scan)"] --> GW["API Gateway (:4000) — Auth · Rate Limits · SSE"]
    GW --> INV["Inventory (:4001) — Stock · Redis Lua · Sweeper"]
    GW --> ORD["Orders (:4002) — Saga · Idempotency · Queue"]
    GW --> PAY["Payments (:4003) — Razorpay · HMAC · Refunds"]
    GW --> TKT["Tickets (:4004) — Ed25519 QR · Check-In"]

    GW --- PG0[("passflow_gateway")]
    INV --- PG1[("passflow_inventory")]
    INV --- REDIS[("Redis 7")]
    ORD --- PG2[("passflow_orders")]
    ORD --- REDIS
    PAY --- PG3[("passflow_payments")]
    TKT --- PG4[("passflow_tickets")]

    INV <--> KAFKA["Apache Kafka 3.9 (KRaft)"]
    ORD <--> KAFKA
    PAY <--> KAFKA
    TKT <--> KAFKA
    KAFKA --> NOTIF["Notifications Worker (Email Stubs)"]

    GW -.-> PROM["Prometheus · Grafana · Jaeger"]
    INV -.-> PROM
    ORD -.-> PROM
    PAY -.-> PROM
    TKT -.-> PROM
```

### Happy Path Checkout Sequence

```mermaid
sequenceDiagram
    actor User
    participant GW as API Gateway
    participant ORD as Orders (Saga)
    participant INV as Inventory
    participant PAY as Payments
    participant K as Apache Kafka
    participant TKT as Tickets

    User->>GW: POST /orders (Idempotency-Key)
    GW->>ORD: Forward with HMAC user context
    ORD->>INV: ReserveStock (Redis Lua + Postgres CHECK)
    INV-->>ORD: StockReserved (10m hold)
    ORD-->>K: outbox -> payment.commands (CreatePaymentOrder)
    K-->>PAY: CreatePaymentOrder
    PAY->>GW: Razorpay webhook (payment.captured)
    PAY-->>K: outbox -> payment.events (PaymentCaptured)
    K-->>ORD: PaymentCaptured
    ORD-->>K: outbox -> inventory.commands (CommitStock)
    ORD-->>K: outbox -> ticket.commands (IssueTickets)
    K-->>TKT: IssueTickets (Ed25519 sign)
    TKT-->>K: outbox -> ticket.events (TicketsIssued)
    K-->>ORD: TicketsIssued -> CONFIRMED
```

### Failure & Compensation Sequence (Late Webhook After Expiry)

```mermaid
sequenceDiagram
    participant SW as Expiry Sweeper
    participant INV as Inventory
    participant K as Apache Kafka
    participant ORD as Orders (Saga)
    participant PAY as Payments

    SW->>INV: FOR UPDATE SKIP LOCKED (expired HELD rows)
    INV->>INV: Return stock to Postgres + Redis
    INV-->>K: ReservationExpired
    K-->>ORD: Mark order EXPIRED
    PAY-->>K: Late PaymentCaptured webhook
    K-->>ORD: Order is EXPIRED -> REFUNDING
    ORD-->>K: payment.commands (RefundPayment)
    K-->>PAY: Process refund -> PaymentRefunded
    PAY-->>K: PaymentRefunded -> REFUNDED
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
│   ├── outbox/               # Reusable FOR UPDATE SKIP LOCKED transactional outbox relay
│   └── observability/        # Prometheus /metrics registry & HTTP latency histograms
├── services/
│   ├── gateway/              # Auth (Drizzle + Postgres), sessions, rate limits, proxy (:4000)
│   ├── inventory/            # Events, tiers, Redis Lua gate, reservations & sweeper (:4001)
│   ├── orders/               # Saga orchestrator, idempotency keys, waiting room SSE (:4002)
│   ├── payments/             # Razorpay orders, raw-body HMAC webhook dedupe, refunds (:4003)
│   ├── tickets/              # Ed25519 QR sign/verify, atomic admissions, sync, SSE (:4004)
│   └── notifications/        # Kafka consumer worker dispatching email stubs
├── tests/
│   └── engine.test.ts        # Vitest contract, Ed25519, HMAC & concurrency tests
├── infra/
│   ├── docker-compose.yml              # Postgres 16, Redis 7, Apache Kafka 3.9 (KRaft)
│   ├── docker-compose.observability.yml # Prometheus, Grafana, Jaeger
│   ├── caddy/Caddyfile                 # Automatic HTTPS reverse proxy
│   ├── k6/on-sale-load.js              # On-sale spike load test
│   └── scripts/replay-webhook.mjs      # 5x Razorpay webhook idempotency test
├── docs/
│   ├── openapi.yaml          # OpenAPI 3.1 gateway spec
│   ├── adr/                  # Architecture Decision Records (001–003)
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

### 4. Generate and apply database migrations
```powershell
pnpm run db:generate:all
pnpm run db:migrate:all
pnpm db:seed:gateway
pnpm db:seed:inventory
```

Review and commit generated migration files under each service's `drizzle/` directory. To run migrations for only one service, use its command, for example `pnpm run db:generate:gateway` and `pnpm run db:migrate:gateway`.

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
- **Docs:** See [docs/openapi.yaml](docs/openapi.yaml) and `docs/adr/`.

## Planned Next Steps

- **Full offline PWA shell** (Service Worker app-shell caching, Dexie/IndexedDB manifest & scan queue, client-side `@noble/ed25519` verification).

## Out of Scope

- Per-seat venue maps (quantity-based tiers only)
- Dynamic pricing, resale marketplace
- Real-money payments, KYC, GST invoicing
