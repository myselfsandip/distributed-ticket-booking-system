# ADR 003: Ed25519 Signed QR Tickets & CAP Trade-off at the Gate

## Status
Accepted

## Context
Venue gates must verify thousands of tickets quickly with single-use enforcement and minimal latency. Online verification can guarantee strict single-use admission, whereas offline gates must keep moving if connectivity drops.

## Decision
- Sign compact ticket payloads (`tid`, `eid`, `tier`, `v`, `iat`) using **Ed25519** (`node:crypto`). Scanners only hold the public key and never the signing key.
- Transferring a ticket increments `version` (`v`), immediately invalidating older QR screenshots with `VERSION_MISMATCH`.
- Online check-ins execute `INSERT INTO admissions (ticket_id, ...) VALUES (...) ON CONFLICT (ticket_id) DO NOTHING RETURNING ticket_id` so two gates scanning concurrently produce exactly one green admission and one red rejection.
- Offline scans are reconciled on sync using registered `clock_offset_ms`: the earliest scan wins and later scans are flagged `DUPLICATE_ADMISSION` for staff review.

## Consequences
- We explicitly embrace the CAP trade-off: **CP** when online (prevent duplicates), **AP + detective reconciliation** when offline (flag duplicates post-sync).
