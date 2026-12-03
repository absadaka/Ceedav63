# General upload security

`POST /api/storage/uploads/request-url` retains the request/PUT contract but now
returns a relative API URL, not an unrestricted direct-to-cloud PUT URL.
The existing cloud signer offers no verified size/header constraint support.
Checking object metadata after a direct upload would be too late to prevent
storage charges. Check-in and completion-report upload paths are unchanged.

General upload metadata requires an integer `size` from 1 through 10 MiB and a
valid MIME `contentType` of at most 127 characters. Optional names are capped at
255 characters. Both clients send the size and use the returned persistent
`objectPath` rather than saving the upload capability as a media reference.

Reservations are charged before issuing a five-minute random capability:

| Scope | Requests/minute | Requests/UTC day | Bytes/UTC day | Bytes/UTC month |
| --- | ---: | ---: | ---: | ---: |
| User | 20 | 200 | 200 MiB | 2 GiB |
| Workshop | 60 | 1,000 | 1 GiB | 10 GiB |

Unused, failed and unclaimed uploads consume these budgets; retries require a
new reservation. PostgreSQL transactions enforce both scopes across instances
and restarts. Budget rows are reused per principal. Expired permits are indexed
and removed on subsequent reservations. The two internal tables are created
additively on first use under a transaction-scoped bootstrap lock. Missing DB
permissions or database failures disable uploads rather than bypassing limits.

PUT consumes the capability atomically before reading bytes. The handler checks
actual bytes, reserved MIME type and any declared Content-Length before writing
to storage. Four active uploads per process, a 30-second absolute receive
deadline and a 10 MiB maximum keep buffering bounded. Storage writes also have
a 30-second timeout and a create-only generation precondition. Capability query
strings are excluded by the existing request logger, and responses use no-store.
Previously issued direct-cloud links can remain usable until their old
15-minute expiry; this change does not revoke existing cloud signatures.

Checks:

```sh
pnpm --filter @workspace/api-server exec vitest run src/routes/storage.test.ts src/routes/jobCheckIns.test.ts
pnpm --filter @workspace/api-server exec tsx src/lib/uploadBudget.integration.ts
```

The integration check uses only the isolated development database and a
disposable schema, including real concurrent quota and replay attempts.
