# ADR 002: Orchestrated Saga & Transactional Outbox over Two-Phase Commit

## Status
Accepted

## Context
Checkout spans four independent databases (`inventory`, `orders`, `payments`, `tickets`). Distributed two-phase commit (2PC) couples service availability and scales poorly under network partitions.

## Decision
- Use an **orchestrated saga** persisted in the `orders` service database (`saga_step`, `status`, `timeline`).
- Pair business writes with a **transactional `outbox` table** polled via `FOR UPDATE SKIP LOCKED` (`@passflow/outbox`) and published to **Apache Kafka** partitioned by `orderId`.
- Every consumer records `messageId` in its **`inbox` table** (unique PK) inside the same transaction as its state update, yielding effectively-once processing over at-least-once delivery.
- Failed messages retry 3 times with exponential backoff and jitter before routing to `<topic>.dlq`.

## Consequences
- Services remain loosely coupled and recover cleanly from broker outages or mid-checkout crashes.
- Explicit compensation paths (`ReleaseStock`, `RefundPayment`) prevent stuck inventory or lost payments.
