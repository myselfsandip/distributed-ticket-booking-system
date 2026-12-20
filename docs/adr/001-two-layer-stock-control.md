# ADR 001: Two-Layer Stock Control (Redis Lua Gate + PostgreSQL Truth)

## Status
Accepted

## Context
During high-demand ticket drops, thousands of concurrent buyers compete for a small finite inventory. Relying purely on naive read-then-write checks causes overselling; sending every request straight to PostgreSQL creates severe row-lock contention.

## Decision
1. **Layer 1 (Redis Lua Admission Gate):** An atomic Lua script checks `available >= qty` and executes `DECRBY` in Redis. Exhausted tiers reject immediately without hitting Postgres.
2. **Layer 2 (PostgreSQL Source of Truth):** A conditional `UPDATE ticket_tiers SET available = available - $1, reserved = reserved + $1 WHERE id = $2 AND available >= $1` executes inside the reservation transaction, guarded by `CHECK (available >= 0)` and `CHECK (sold + reserved + available = total)`.
3. **Compensation & Reconciliation:** If Postgres rejects or rolls back after Redis decremented, the service immediately re-increments Redis. A periodic reconciliation job resets Redis counters from Postgres.

## Consequences
- Zero overselling invariant is guaranteed by Postgres constraints regardless of Redis drift or crashes.
- Redis absorbs burst traffic and keeps p95 latency low under on-sale spikes.
