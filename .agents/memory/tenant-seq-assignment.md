---
name: Per-tenant sequence assignment
description: How INV/QT/JC refs get their seq safely under concurrency
---

Per-tenant document numbers (invoices, quotations) are assigned via `max(seq)+1`, which is racy.

**Rule:** any insert that assigns a `seq` must go through `retryOnSeqConflict()` + `withTenantSeqLock()` in `artifacts/api-server/src/lib/seqInsert.ts` (transaction + `pg_advisory_xact_lock(hashtext(tenant_id))`, retry on 23505). Unique constraints `(tenant_id, seq)` exist on invoices and quotations.

**Why:** plain retry-on-23505 was not enough — with the DB ~165ms away, concurrent retriers kept recomputing the same max and exhausted 3 attempts (2 of 5 parallel creates failed). The DB-side advisory lock serializes assignment and works across autoscale instances.

**How to apply:** new tables with seq columns (jobs, bookings still use the raw racy pattern) should get the same unique constraint + lock/retry wrapper when hardened.
