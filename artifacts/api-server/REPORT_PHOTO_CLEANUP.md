# Abandoned report photo cleanup

Unconfirmed completion-report uploads expire after 24 hours. The staging PUT
capability expires after 15 minutes, well before cleanup can delete its object.
Expired reservations no longer use the report's 80-upload allowance, and cannot
be confirmed; the technician must upload that photo again.

The API runs a cleanup pass at startup and every minute **only in an actual
production deployment** (`REPLIT_DEPLOYMENT=1`). Preview never runs the worker,
even when built with `NODE_ENV=production`. Each tenant pass handles at most 25
expired reservations and applies its database tenant context.

Each reservation is locked and rechecked before deletion. Confirmed assets are
never selected. Only `/objects/uploads/<uuid>` staging paths may be deleted;
immutable `/objects/report-evidence/` files are refused. Storage deletion happens
before database deletion. Missing objects succeed, while storage/database
failures retain a retryable reservation. Multiple servers skip locked rows.
Logs report deleted/failed totals without file contents or upload URLs.

For an API that scales to zero, the same bounded pass is available as
`pnpm --filter @workspace/api-server run cleanup-report-photos` for an hourly
scheduled production job with the same database and private-storage configuration.
It fails outside a production deployment and exits unsuccessfully on cleanup
failures. No schedule or production deployment is changed by this code change.

This only handles tracked unconfirmed reservations. It does not scan buckets,
delete confirmed evidence, or remove untracked files left by a crash while
copying a confirmed photo.

Tests:
`pnpm --filter @workspace/api-server exec vitest run src/services/reportEvidence.test.ts src/services/reportEvidenceCleanup.integration.test.ts`

The integration fixtures use a connection-local temporary table in the isolated
development database; cloud deletion is stubbed. They never sweep real uploads.
