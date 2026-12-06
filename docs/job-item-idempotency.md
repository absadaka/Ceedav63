# Retrying Job Card service and part additions

`POST /api/jobs/:id/parts` accepts an optional `Idempotency-Key` header.
Use a cryptographically random UUID for each intentional addition. Keep that
key and the same request body when retrying after a timeout, disconnect, or
unreadable response. The workshop form does this for both services and parts
while the form remains mounted. A successful response resets the key; a changed
draft starts a new addition. This is not an offline queue or cross-reload recovery.

- Keys are scoped to the workshop, not a single server or browser.
- Repeating a key and matching normalized input returns the original `201`
  response, even if the original item was later edited or deleted.
- Reusing a key for another job or different item details returns `409`.
- Keys must contain 16–128 letters, digits, hyphens or underscores; invalid
  headers return `400`.
- Omitting a key preserves legacy behavior: every POST is a new addition.
- Receipts are retained until workshop deletion. Do not expire receipts without
  also defining a bounded client retry window; expiration can permit duplicates.

The receipt, item, quotation revision/audit, and draft/sent invoice updates
commit in the same database transaction. A shared advisory lock serializes
requests for the same workshop/key, including requests on separate API replicas.
Replays do not rerun mutation-only inspection checks, revoke a later approval,
append audit notes, or rewrite invoices. Normal request authentication,
tenant isolation and access middleware still run.

## Schema rollout

The additive migration is `lib/db/migrations/0020_job_item_submissions.sql`,
registered in the migration journal and represented in the Drizzle schema.
Apply it to the intended database **before** running this version of the API.
No production migration is authorized or applied as part of this change.
Production schema changes require separate explicit permission. Do not run the
entire historical migration chain against an existing external database without
checking its migration history first.

## Verification

```sh
pnpm --filter @workspace/web-app exec tsx --test src/lib/jobItemSubmission.test.ts
pnpm --filter @workspace/api-server exec tsx src/lib/jobItemSubmission.integration.ts
```

The integration script refuses production, applies only the additive receipt
table migration in development, creates fictional workshops, and deletes only
those workshops afterward. It drops a real HTTP response after commit, races
independent requests, tests conflicts and tenant isolation, verifies original
quotation approval snapshots and invoice totals, and tests atomic rollback using
a short-lived invoice-insert trigger restricted to its fictional invoice.
The trigger is removed in `finally`.
