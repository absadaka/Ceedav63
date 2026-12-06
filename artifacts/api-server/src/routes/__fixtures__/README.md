# Cross-process billing tests

Run from the workspace root:

```sh
pnpm --filter @workspace/api-server exec vitest run src/routes/billing.concurrency.test.ts
```

Requires PostgreSQL's `initdb` and `pg_ctl` on `PATH`, running as a non-root user.
Missing prerequisites fail the suite rather than silently skipping it. No Docker,
database URL, Stripe key, connector, or shared development snapshot is needed.

Each run initializes its own temporary PostgreSQL cluster and synthetic records.
Only the two table shapes used by checkout are created from the real schema;
this suite does not test migrations or unrelated schema constraints.

Two independent Node processes mount the real billing router with real Drizzle
connections. Test-only bundle aliases replace database initialization and Stripe
client construction, without changing production code. Child environments are
whitelisted, so workspace credentials cannot reach them. The Stripe SDK sends
HTTP requests exclusively to a loopback fixture server.

HTTP barriers keep one checkout transaction open while the other request runs.
The same-tenant and rollback tests inspect `pg_locks` and `pg_stat_activity` to
verify an actual waiter on a separate database connection/process. The
different-tenant test requires the second checkout to finish before releasing
the first. The HTTP fixture deliberately does not deduplicate checkout creation
by idempotency key, so Stripe idempotency cannot hide a broken database lock.

Teardown drains requests, stops both API processes, closes the fake Stripe
server, stops PostgreSQL, and deletes the temporary cluster and worker bundle.
