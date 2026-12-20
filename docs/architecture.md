# Passflow Architecture

## System Overview

```mermaid
flowchart TD
    Web["Next.js Web App + Scanner PWA (/scan)"] --> GW["API Gateway (:4000)\nJWT Auth · Rate Limits · Proxy · SSE"]
    GW --> INV["Inventory Service (:4001)\nEvents · Tiers · Reservations · Sweeper"]
    GW --> ORD["Orders Service (:4002)\nSaga Orchestrator · Idempotency · Waiting Room"]
    GW --> PAY["Payments Service (:4003)\nRazorpay · Raw-Body HMAC · Refunds"]
    GW --> TKT["Tickets Service (:4004)\nEd25519 QR · Atomic Admissions · Live SSE"]

    INV --- PG1[(passflow_inventory)]
    INV --- REDIS[(Redis 7)]
    ORD --- PG2[(passflow_orders)]
    ORD --- REDIS
    PAY --- PG3[(passflow_payments)]
    TKT --- PG4[(passflow_tickets)]
    GW --- PG0[(passflow_gateway)]

    INV <--> KAFKA["Apache Kafka 3.9 (KRaft)"]
    ORD <--> KAFKA
    PAY <--> KAFKA
    TKT <--> KAFKA
    KAFKA --> NOTIF["Notifications Worker\nEmail Stubs"]

    GW -.-> PROM["Prometheus + Grafana + Jaeger"]
    INV -.-> PROM
    ORD -.-> PROM
    PAY -.-> PROM
    TKT -.-> PROM
```

## Happy Path Checkout Sequence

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

## Failure & Compensation Sequence (Late Webhook After Expiry)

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
