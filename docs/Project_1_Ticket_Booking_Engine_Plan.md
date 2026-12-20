# Project 1: Distributed Ticket-Booking Engine with QR Check-In

**Stack:** Node.js, TypeScript, PostgreSQL, Redis, Kafka-compatible broker, Next.js
**Duration:** 5 to 6 weeks
**Purpose:** Resume project that proves distributed-systems skills (consistency, failure recovery, idempotency) with a demo an interviewer can watch in two minutes.

---

## 1. One-Paragraph Pitch

A ticketing backend that sells a limited number of tickets to thousands of simultaneous buyers without ever overselling. Orders run as a saga across independent services (inventory, orders, payments, tickets). Every ticket carries a signed QR code, and a scanner PWA admits people at the gate, including offline, with duplicate detection when devices reconnect.

**The three claims this project must prove with numbers:**
1. Zero oversold tickets under concurrent load.
2. No lost or half-finished orders when a service dies mid-checkout.
3. A ticket cannot be admitted twice, even when two gates scan it at the same moment or while offline.

---

## 2. Scope

### In scope (must build)
- Events and ticket tiers with limited stock
- Reservation with expiry, checkout, Razorpay test-mode payment
- Order saga with compensation (release stock, refund)
- Signed QR tickets and single-use check-in
- Scanner PWA (online first, offline later)
- Rate limiting and a waiting room for the on-sale spike
- Observability dashboards, load tests, failure-injection tests

### Out of scope (name these in the README as future work)
- Seat maps with per-seat selection (tiers with quantity only)
- Dynamic pricing, resale marketplace, multi-region deployment
- Real money, KYC, GST invoices

---

## 3. Architecture

```
Next.js web app        Scanner PWA (Next.js route group /scan)
        \                     /
         \                   /
          API Gateway (auth, rate limit, waiting room)
                  |
   +--------------+---------------+----------------+
   |              |               |                |
Inventory      Orders          Payments         Tickets
service        service         service          service
(catalog,      (saga           (Razorpay,       (QR sign/verify,
 stock,        orchestrator)    webhooks,        check-in, scan
 reservations)                  refunds)         events)
   |              |               |                |
   +------- Kafka-compatible broker (commands + events) -------+
   |              |               |                |
Postgres       Postgres        Postgres         Postgres
(inventory     (orders         (payments        (tickets
 schema)        schema)         schema)          schema)

Shared: Redis (stock gate, reservations TTL helper, rate limits, waiting room, idempotency cache)
Notification worker consumes events and sends email (stub provider)
Observability: OpenTelemetry -> Jaeger or Tempo, Prometheus -> Grafana, pino logs
```

**Rules of the architecture**
- Each service owns its own schema. No service reads another service's tables.
- Services talk only through the broker (async) or the gateway (sync, user-facing).
- A service never writes to its database and publishes to the broker as two separate steps. It uses the transactional outbox.
- Every consumer is idempotent (inbox table).

---

## 4. Technology Choices

| Area | Choice | Why |
|---|---|---|
| Language | TypeScript (strict mode) | You already use it; types make message contracts safer |
| HTTP | Express (or Fastify) | Familiar; Fastify is a fine swap if you want speed |
| Validation | Zod | One schema for request validation and TypeScript types |
| ORM/queries | Drizzle ORM | Close to SQL; you need explicit control over locking and conditional updates |
| Database | PostgreSQL 16+ | Transactions, `SELECT ... FOR UPDATE SKIP LOCKED`, unique constraints |
| Cache/coordination | Redis 7+ | Atomic Lua scripts, TTL, sorted sets for the waiting room |
| Broker | Kafka API via Redpanda (local) | Redpanda is a single binary, Kafka-compatible, lighter than Kafka for a laptop or small VPS |
| Kafka client | `@confluentinc/kafka-javascript` | KafkaJS-compatible promisified API; actively released. KafkaJS is still widely used but its main branch has been quiet since August 2024 (see references) |
| Payments | Razorpay (test mode) | You have used it on the news platform |
| QR render (server) | `qrcode` npm package | Generates the QR image for emails and the ticket page |
| QR scan (browser) | `barcode-detector` ponyfill | Uses the native BarcodeDetector where available, falls back to ZXing compiled to WebAssembly. `html5-qrcode` is unmaintained (last release April 2023), so avoid it |
| Signatures | Node `crypto` (Ed25519) on server, `@noble/ed25519` in the browser | Avoids WebCrypto Ed25519 support gaps on older browsers |
| PWA | Serwist or Workbox for the service worker, Dexie for IndexedDB | Offline shell plus local ticket manifest and scan queue |
| Web UI | Next.js + Tailwind | Matches your existing skills |
| Rate limiting | `rate-limiter-flexible` with Redis | Sliding window and token bucket out of the box |
| Metrics/tracing | `prom-client`, OpenTelemetry JS SDK, Prometheus, Grafana, Jaeger | Industry standard stack |
| Logging | pino with a correlation ID on every log line | Cheap structured logs |
| Testing | Vitest, Testcontainers, k6, Toxiproxy | Unit, real-database integration, load, and network-fault tests |
| Monorepo | pnpm workspaces + Turborepo | Shared libs without publishing packages |
| Infra | Docker Compose, Caddy (automatic HTTPS), one VPS | Camera access in browsers requires HTTPS, and Caddy makes that trivial |
| CI | GitHub Actions | Lint, type-check, unit and integration tests on every push |

---

## 5. Repository Layout

```
ticket-engine/
  apps/
    web/
    scanner/
  services/
    gateway/
    inventory/
    orders/
    payments/
    tickets/
    notifications/
  packages/
    contracts/
    outbox/
    kafka/
    idempotency/
    observability/
    config/
  infra/
    docker-compose.yml
    docker-compose.observability.yml
    caddy/
    grafana/
    k6/
  docs/
    architecture.md
    adr/
    runbook.md
  .github/workflows/ci.yml
```

`packages/contracts` holds Zod schemas for every command and event. Both producer and consumer import them, so a breaking change fails the build.

---

## 6. Core Designs (the interview material)

### 6.1 Never oversell: two-layer stock control

**Problem:** thousands of requests compete for 100 tickets.

**Design**
1. **Redis admission gate.** A Lua script atomically checks `available >= qty` and decrements a Redis counter for the tier. If it fails, reject immediately. This protects Postgres from the flood.
2. **Postgres is the source of truth.** A conditional update runs inside the transaction that inserts the reservation:

```sql
UPDATE ticket_tiers
SET available = available - $1
WHERE id = $2 AND available >= $1
RETURNING available;
```

   Zero rows returned means sold out. The database constraint `CHECK (available >= 0)` is a last line of defence.
3. If step 2 fails after step 1 succeeded, the service re-increments the Redis counter (compensation).
4. A reconciliation job periodically rebuilds the Redis counter from Postgres, so drift is corrected.

**Invariant to state in the README:** Postgres `available` never goes below zero, and `sold + reserved + available = total` always holds. Redis may be conservative but is never authoritative.

**Stretch:** shard hot tiers into N stock rows to reduce row-lock contention, and measure the throughput difference.

### 6.2 Reservations expire

- A reservation row has `status` (`HELD`, `COMMITTED`, `RELEASED`, `EXPIRED`) and `expires_at` (default 10 minutes).
- A sweeper job claims expired rows with `FOR UPDATE SKIP LOCKED` so several instances can run safely, then returns stock to both Postgres and Redis and emits `ReservationExpired`.
- Do not rely on Redis keyspace notifications as the source of truth. They can be lost.

### 6.3 Order saga (orchestration)

The orders service is the orchestrator and stores the saga state in its own table.

```
CREATED
  -> RESERVING            (command: ReserveStock)
  -> RESERVED             (event: StockReserved)
  -> PAYMENT_PENDING      (command: CreatePaymentOrder)
  -> PAID                 (event: PaymentCaptured)
  -> COMMITTING           (command: CommitStock)
  -> ISSUING_TICKETS      (command: IssueTickets)
  -> CONFIRMED            (event: TicketsIssued)

Failure paths:
  StockRejected            -> FAILED
  Payment failed or timeout -> RELEASING -> EXPIRED   (command: ReleaseStock)
  TicketIssue fails after retries -> REFUNDING -> REFUNDED   (commands: RefundPayment, ReleaseStock)
```

**Edge cases you must handle and test**
- Payment captured after the reservation expired: try to re-reserve; if stock is gone, refund automatically.
- Duplicate or out-of-order Razorpay webhooks (see 6.5).
- Orchestrator crashes between steps: on restart it resumes from the persisted saga state and re-issues the pending command. Commands are idempotent, so repeats are safe.

### 6.4 Transactional outbox and inbox

- **Outbox:** in the same database transaction as the business change, insert a row into `outbox`. A relay process polls unsent rows (`FOR UPDATE SKIP LOCKED`), publishes to the broker, then marks them sent. Delivery is at-least-once.
- **Inbox:** every consumer records `message_id` in an `inbox` table with a unique constraint in the same transaction as its work. A duplicate delivery hits the constraint and is skipped.
- Together they give effectively-once processing without distributed transactions.

### 6.5 Payments and webhooks

Based on Razorpay's webhook documentation:
- Verify the `X-Razorpay-Signature` header using HMAC-SHA256 over the **raw request body**. Do not parse and re-serialize the body before verifying. In Express, capture the raw body for that route.
- Deduplicate using the `x-razorpay-event-id` header (unique per event) in a `webhook_events` table with a unique constraint.
- Do not assume order. A `payment.captured` may arrive without a prior `payment.authorized`; treat the state machine as order-tolerant.
- Webhooks need a public URL. Localhost cannot receive them, so use a tunnel. Razorpay blocks several common tunnel domains, so check their list before choosing one.

### 6.6 Idempotency for client requests

- `POST /orders` requires an `Idempotency-Key` header.
- Store `(key, user_id, request_hash, response, status)`. Same key and same hash returns the stored response. Same key with a different hash returns 422.
- This makes network retries and double-clicks safe.

### 6.7 Waiting room and rate limiting

- On-sale events enable a waiting room. Users join a Redis sorted set (score = join time). A releaser admits N users per second by issuing a short-lived signed token that the gateway requires on `POST /orders`.
- Users see their position through SSE.
- Rate limits: per user, per IP, and per endpoint, with Redis-backed sliding windows. Return `429` with `Retry-After`.
- State clearly in the README that this raises the cost of bots but does not eliminate them.

### 6.8 Signed QR tickets

**Payload (compact):** ticket ID, event ID, tier, ticket version, issued-at. Sign with Ed25519; encode `payload.signature` as base64url.

- The ticket service holds the private key. Scanners hold only the **public key**, so they can verify without calling the server.
- `version` increments when a ticket is transferred, so old QR codes become invalid.
- **Optional rotating QR (online-only mode):** a TOTP-style token (see RFC 6238) refreshed every 30 seconds defeats screenshots. Trade-off to document: offline verification would need per-ticket secrets on the scanner, which weakens security if a device is stolen. Recommend rotating mode online, static signed mode offline.

### 6.9 Single-use check-in

```sql
INSERT INTO admissions (ticket_id, gate_id, device_id, admitted_at)
VALUES ($1, $2, $3, now())
ON CONFLICT (ticket_id) DO NOTHING
RETURNING ticket_id;
```

- One row returned: admit (green).
- Zero rows: already used; look up and show the gate and time (red).
- Every scan attempt, valid or not, is also appended to `scan_events` for audit.

### 6.10 Offline scanning and sync (hardest part, build last)

1. Before the event, an authorized scanner downloads a **manifest** for the event: ticket IDs with status and version, plus the public key. Store in IndexedDB (Dexie).
2. Offline, the scanner verifies the signature locally, checks the manifest, and records the scan in a local queue with device ID, device timestamp, and a local sequence number. It marks the ticket used locally so the same device never admits twice.
3. On reconnect (the `online` event, plus a manual "Sync now" button because the Background Sync API is Chromium-only), the scanner uploads queued scans.
4. The server appends all scans to `scan_events`. For each ticket, the earliest scan (using the device's registered clock offset) wins as the admission; any later scan from another device is flagged `DUPLICATE_ADMISSION` for staff review.
5. The server returns an updated manifest delta.

**Be honest in the README:** two gates offline can both admit the same ticket. The system detects and reports it after the fact. It cannot prevent it without connectivity. That is the classic consistency-versus-availability trade-off, and stating it clearly is a strength.

---

## 7. Data Model (key tables)

**inventory**
```sql
events(id, organizer_id, title, venue, starts_at, status, on_sale_at)
ticket_tiers(id, event_id, name, price_paise, total, available, CHECK (available >= 0))
reservations(id, order_id, tier_id, qty, status, expires_at, created_at)
outbox(id, aggregate_id, topic, payload, created_at, sent_at)
inbox(message_id PRIMARY KEY, processed_at)
```

**orders**
```sql
orders(id, user_id, status, total_paise, saga_step, created_at, updated_at)
order_items(id, order_id, tier_id, qty, unit_price_paise)
idempotency_keys(key, user_id, request_hash, response_body, status_code, created_at)
outbox(...)  inbox(...)
```

**payments**
```sql
payments(id, order_id, razorpay_order_id, razorpay_payment_id, status, amount_paise)
webhook_events(event_id PRIMARY KEY, type, received_at)
refunds(id, payment_id, status, amount_paise)
outbox(...)  inbox(...)
```

**tickets**
```sql
tickets(id, order_id, event_id, tier_id, owner_user_id, status, version, created_at)
devices(id, gate_id, name, public_key, clock_offset_ms, registered_at)
admissions(ticket_id PRIMARY KEY, gate_id, device_id, admitted_at)
scan_events(id, ticket_id, gate_id, device_id, scanned_at_device, received_at, result)
outbox(...)  inbox(...)
```

Store money as integer paise, never floats.

---

## 8. API Surface (gateway)

| Method | Path | Notes |
|---|---|---|
| POST | /auth/register, /auth/login | JWT access + refresh |
| GET | /events, /events/:id | Cacheable reads |
| POST | /queue/join | Waiting room |
| GET | /queue/status | SSE position stream |
| POST | /orders | Requires `Idempotency-Key` and queue token during on-sale |
| GET | /orders/:id | Status and saga step |
| POST | /webhooks/razorpay | Raw body, signature check, dedupe |
| GET | /tickets, /tickets/:id/qr | Owner only |
| POST | /tickets/:id/transfer | Bumps version |
| POST | /scanner/devices/register | Gate staff only |
| GET | /scanner/events/:id/manifest | Signed manifest for offline use |
| POST | /scanner/verify | Online check-in |
| POST | /scanner/sync | Upload offline scans |
| GET | /admin/events/:id/live | SSE entries-per-gate and capacity |

Roles: `customer`, `organizer`, `gate_staff`, `admin`. Publish an OpenAPI spec; Project 2 (the AI agent) consumes it.

---

## 9. Messaging Contracts

Topics: `inventory.commands`, `inventory.events`, `payment.commands`, `payment.events`, `ticket.commands`, `ticket.events`, `order.events`.

Every message envelope: `messageId`, `correlationId` (the order ID), `causationId`, `type`, `version`, `occurredAt`, `payload`. Partition by `orderId` so one order's messages stay ordered.

Add a dead-letter topic per consumer group. After N failed attempts with exponential backoff and jitter, move the message to the dead-letter topic and raise an alert.

---

## 10. Observability

- **Tracing:** propagate trace context through HTTP and Kafka headers, so one checkout is one trace across all services.
- **Metrics (Prometheus):** request rate and latency per route, stock gate rejects, reservation holds and expiries, saga step durations, outbox lag, consumer lag, dead-letter count, check-ins per minute per gate.
- **Dashboards (Grafana):** (1) On-sale overview, (2) Saga health, (3) Gate entry live view.
- **Alerts (optional):** outbox lag above threshold, dead-letter count above zero.

---

## 11. Testing Strategy

| Level | What | Tool |
|---|---|---|
| Unit | Saga state transitions, QR sign/verify, idempotency logic | Vitest |
| Integration | Each service against real Postgres, Redis, broker | Testcontainers |
| Concurrency | 500 parallel reservations on 50 stock; assert exactly 50 succeed | Vitest + Promise.all |
| Load | Ramp to target buyers; assert 0 oversold and report p95 | k6 |
| Fault injection | Kill a service mid-checkout; add latency or drop connections | `docker kill`, Toxiproxy |
| Contract | Producers and consumers share Zod schemas | Type-check in CI |
| Scanner | Two scanners, same ticket, parallel; offline then sync | Playwright or scripted API calls |

**Failure scenarios to automate**
1. Kill payments service after reservation, before payment. Expect the reservation to expire and stock to return.
2. Kill orders service mid-saga. Expect resume on restart and no duplicate side effects.
3. Replay the same Razorpay webhook five times. Expect one state change.
4. Drop the broker for 30 seconds. Expect outbox backlog then full drain, no lost events.

---

## 12. Week-by-Week Plan

| Week | Deliverables | Done when |
|---|---|---|
| 1 | Monorepo, Docker Compose (Postgres, Redis, broker), shared packages (outbox, kafka wrapper, idempotency, observability), gateway skeleton with auth, CI | `docker compose up` starts everything; CI green; a traced request flows gateway to one service |
| 2 | Inventory service, Redis stock gate, reservations and expiry sweeper, concurrency test, first k6 baseline | 500 parallel reservations on 50 stock gives exactly 50 successes |
| 3 | Orders saga, payments with Razorpay test mode and webhooks, outbox/inbox everywhere, compensation paths | Happy path completes; each failure path ends in a clean state |
| 4 | Tickets service, QR signing, scanner PWA online mode, atomic admission, live gate dashboard | Two phones scan one ticket at once: one green, one red |
| 5 | Offline manifest, scan queue and sync with duplicate flagging, waiting room, rate limiting, Grafana dashboards | Offline scans sync correctly; duplicates flagged |
| 6 | Failure-injection suite, final load test report, hardening, deploy to VPS with HTTPS, README, architecture diagram, 2-minute demo video | Public demo URL works; report published in `docs/` |

**If you fall behind, cut in this order:** rotating QR, stock sharding, waiting room, notification service. Do not cut the saga, the outbox, or the load and failure tests.

---

## 13. Demo Script (2 minutes)

1. Show the Grafana on-sale dashboard.
2. Start the k6 test: many virtual buyers against 100 tickets.
3. Result screen: 100 sold, 0 oversold, p95 latency shown.
4. Run `docker kill payments` mid-run. Show orders recovering and stock released.
5. Open the scanner on two phones. Scan the same ticket at once: one green, one "already used at Gate B, 18:04".
6. Switch one phone to airplane mode, scan, reconnect, show the sync and the duplicate flag.

---

## 14. README and Portfolio Checklist

- Live demo URL and demo logins (customer, gate staff)
- Architecture diagram and a sequence diagram of the happy path and one failure path
- "Design decisions" section linking ADRs (why outbox, why Redis gate plus Postgres truth, why orchestration over choreography)
- Load-test report with hardware used and **measured** numbers (do not copy targets; report what you actually achieved)
- Known limitations (offline double admission, bots, single region)
- 2-minute demo video

**Targets to aim for (adjust to your hardware):** 2,000 concurrent buyers for 200 tickets on a small 4-vCPU VPS; stretch goal 5,000. Report the real result.

**Resume bullet examples (fill in your measured values):**
- Built an event-ticketing backend (Node.js, TypeScript, Postgres, Redis, Kafka) as five services with an orchestrated saga, transactional outbox, and idempotent consumers; zero oversell across N concurrent buyers in load tests.
- Implemented Ed25519-signed QR tickets and an offline-capable scanner PWA with duplicate-admission detection on sync; verified with two-device concurrent scan tests.
- Automated failure-injection tests (service kills, duplicate webhooks, broker outage) proving no lost orders and full stock recovery.

**Interview topics you will be able to discuss:** CAP trade-offs at the gate, why not two-phase commit, at-least-once plus idempotency, hot-row contention, saga compensation design, clock skew in offline sync.

---

## 15. Risks and Mitigations

| Risk | Mitigation |
|---|---|
| Scope creep | Tiers with quantity only; no seat maps |
| Too many services for the time | Build inventory and orders first; merge notification into orders as a worker if needed |
| Razorpay webhooks hard to test locally | Use a tunnel and Razorpay test mode; keep a recorded-payload replay script |
| Demo hardware too small for target load | Run the load test from a separate machine; report the achieved number honestly |
| Camera needs HTTPS | Caddy on the VPS; `localhost` works for development |

---

## 16. References

**Distributed-systems patterns**
- Saga pattern: https://microservices.io/patterns/data/saga.html
- Transactional outbox: https://microservices.io/patterns/data/transactional-outbox.html
- Polling publisher: https://microservices.io/patterns/data/polling-publisher.html
- Idempotent consumer: https://microservices.io/patterns/communication-style/idempotent-consumer.html
- Stripe on idempotency (design rationale): https://stripe.com/blog/idempotency
- Stripe API idempotent requests: https://docs.stripe.com/api/idempotent_requests
- Martin Kleppmann, "How to do distributed locking": https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html
- Book: *Designing Data-Intensive Applications* (Kleppmann) for replication, consistency, and stream processing
- Book: *Microservices Patterns* (Chris Richardson) for saga and outbox in depth
- Ticketmaster system-design walkthrough (some content is premium): https://www.hellointerview.com/learn/system-design/problem-breakdowns/ticketmaster

**Data stores and messaging**
- PostgreSQL locking clause (`FOR UPDATE`, `SKIP LOCKED`): https://www.postgresql.org/docs/current/sql-select.html
- PostgreSQL transaction isolation: https://www.postgresql.org/docs/current/transaction-iso.html
- Redis Lua scripting (EVAL): https://redis.io/docs/latest/develop/programmability/eval-intro/
- Redis distributed locks and caveats: https://redis.io/docs/latest/develop/clients/patterns/distributed-locks/
- Apache Kafka documentation: https://kafka.apache.org/documentation/
- Redpanda documentation: https://docs.redpanda.com
- Confluent JavaScript client (KafkaJS-compatible API): https://github.com/confluentinc/confluent-kafka-javascript
- KafkaJS client comparison and maintenance notes (2026): https://dev.to/getkafma/kafkajs-in-2026-what-still-works-and-what-to-watch-k00
- Drizzle ORM: https://orm.drizzle.team/docs/overview
- Zod: https://zod.dev
- rate-limiter-flexible: https://github.com/animir/node-rate-limiter-flexible

**Payments**
- Razorpay webhook validation, idempotency, and ordering: https://razorpay.com/docs/webhooks/validate-test/
- Razorpay documentation index: https://razorpay.com/docs/

**QR, crypto, PWA**
- RFC 8032 (EdDSA / Ed25519): https://datatracker.ietf.org/doc/html/rfc8032
- RFC 6238 (TOTP, for rotating tokens): https://datatracker.ietf.org/doc/html/rfc6238
- Node.js `crypto` module: https://nodejs.org/api/crypto.html
- `@noble/ed25519`: https://github.com/paulmillr/noble-ed25519
- `barcode-detector` (BarcodeDetector ponyfill using ZXing WASM): https://www.npmjs.com/package/barcode-detector
- MDN Barcode Detection API (support varies by browser and OS): https://developer.mozilla.org/en-US/docs/Web/API/Barcode_Detection_API
- `qrcode` (generation): https://www.npmjs.com/package/qrcode
- MDN Service Worker API: https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API
- web.dev Progressive Web Apps course: https://web.dev/learn/pwa
- Workbox: https://developer.chrome.com/docs/workbox
- Serwist: https://serwist.pages.dev
- Dexie.js (IndexedDB): https://dexie.org

**Observability and testing**
- OpenTelemetry for JavaScript: https://opentelemetry.io/docs/languages/js/
- prom-client: https://github.com/siimon/prom-client
- Grafana k6: https://grafana.com/docs/k6/latest/
- Toxiproxy (network fault injection): https://github.com/Shopify/toxiproxy
- Testcontainers for Node.js: https://node.testcontainers.org
- pino: https://getpino.io

**Verify at build time:** library versions, Razorpay's blocked tunnel domains, and browser support tables change. Check each tool's docs when you install it.
