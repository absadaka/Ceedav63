# Threat Model

## Project Overview

CEEDA is a public, internet-facing multi-tenant SaaS for automotive workshops. It includes a tenant web app, a platform admin console, a technician mobile app, and an Express API backed by PostgreSQL and object storage. Authentication and authorization are implemented in application code rather than by a managed identity provider.

## Assets

- **Tenant business data** — customer records, vehicles, bookings, quotations, jobs, invoices, payments, support tickets, and internal notes. Exposure affects tenant confidentiality and commercial operations.
- **Tenant and platform identities** — tenant staff accounts, platform staff accounts, role assignments, and any mechanism used to persist sessions. Compromise enables impersonation and privilege escalation.
- **Billing and communication integrations** — tenant integration settings for Stripe, WhatsApp, SMS, and outbound email metadata. Misuse can redirect payments or abuse third-party messaging accounts.
- **Uploaded media and stored documents** — job photos, technician uploads, and printable invoice/quotation views. These may contain customer PII, vehicle details, and internal workshop notes.
- **Platform-wide administrative control** — tenant management, impersonation, support tooling, feature flags, and plan management in the admin console. Compromise affects every tenant.

## Trust Boundaries

- **Browser/mobile client to API** — all tenant and admin actions cross this boundary. Clients are untrusted and must not be treated as proof of identity or role.
- **Tenant user to tenant admin boundary** — owner/admin capabilities must be enforced server-side, not just hidden in the UI.
- **Tenant to platform boundary** — tenant-scoped identities must never be able to reach platform-admin functionality.
- **Platform role boundary** — within the admin console, `platform_readonly`/`platform_support` must not perform write actions reserved for `platform_admin`/`platform_finance`.
- **API to PostgreSQL** — application code enforces tenant isolation and role checks before database access.
- **API to object storage** — uploaded objects and presigned URLs must be scoped to the authenticated principal and object ACLs must be enforced on reads.
- **Public internet to public endpoints** — onboarding, OAuth, payment callbacks, health, printable documents, and any explicitly public route must not expose authenticated data or privileged state transitions.

## Scan Anchors

- **Production entry points:** `artifacts/api-server/src/app.ts`, `artifacts/api-server/src/routes/`, `artifacts/web-app/src/main.tsx`, `artifacts/admin-console/src/hooks/useAdminAuth.tsx`, `artifacts/technician/lib/api.ts`
- **Highest-risk areas:** `routes/invoices.ts` and `routes/jobs.ts` (foreign-key links `client_id`/`vehicle_id`/`quotation_id` accepted without tenant verification, then read back via unscoped joins); `routes/admin.ts` (per-endpoint platform-role enforcement is inconsistent); `routes/authGoogle.ts` (OAuth state not browser-bound); `routes/storage.ts` (unbounded upload URL issuance)
- **Confirmed clean / hardened since last scan:** `requireTenant` middleware; `requirePlatformAdmin` HMAC cookie chain; quotations line-item and advance-payment write paths (now tenant-scoped + `assertFinanceRole`); `POST /team/invite` and all `team.ts` mutations (tenant-scoped, row-locked, owner/admin gated); invoice `void`/`payment`/`delete` (guarded by `assertFinanceRole`, payments scoped to invoice+tenant); auth rate limiting present (`middleware/rateLimit.ts`); password-reset/invite/email-verify tokens high-entropy, expiring, single-use; Stripe webhook raw-body signature verification; object ACL fail-closed reads; docToken/email secret fallbacks are domain-separated/scoped (not raw key reuse).
- **Public vs authenticated vs admin surfaces:** public routes carved out by `isPublicPath()` in `middleware/requireTenant.ts`; platform routes through `routes/admin.ts` (self-authenticated, NOT behind tenantMiddleware); tenant routes require `requireTenant`.
- **Dev-only areas:** `artifacts/mockup-sandbox/` is out of scope for production unless separately deployed.

## Threat Categories

### Spoofing

Identity is application-managed. `requireTenant` validates the `x-session-token` (sha256 → sessions table) and tenant membership before attaching `req.user`/`req.tenant`. The admin console uses HMAC-signed HttpOnly cookies. Google OAuth login is the current weak point: the callback does not bind the OAuth `state`/nonce to the initiating browser, enabling OAuth **login CSRF** (victim silently logged into an attacker-controlled account). See `.local/new_vulnerabilities/authentication/`.

### Tampering

Core financial write paths (quotations lines/advance, invoice payments/void/delete, team mutations) are now correctly tenant-scoped and role-gated — this is a change from the previous scan. Remaining gap: invoice and job creation/update accept caller-supplied foreign keys (`client_id`, `vehicle_id`, `quotation_id`) without verifying those records belong to the caller's tenant.

### Information Disclosure

Primary record lookups are tenant-scoped, but **second-order cross-tenant disclosure** exists: an attacker can attach another tenant's `client_id`/`vehicle_id` to their own invoice, or another tenant's `quotation_id` to their own job, then read the linked record back through unscoped joins in `GET /invoices/:id` and `GET /jobs/:id`. This leaks customer PII (name/phone/email), vehicle details, and quotation terms/advance payments. Feasibility is gated by knowledge of an unguessable UUID. See `.local/new_vulnerabilities/access-control-idor/`.

### Denial of Service

Auth endpoints now have rate limiting (`middleware/rateLimit.ts`). The authenticated storage upload endpoint (`POST /storage/uploads/request-url`) issues unbounded presigned PUT URLs with no per-tenant volume/size limit, allowing storage/cost exhaustion by any tenant user. See `.local/new_vulnerabilities/resource-abuse/`.

### Elevation of Privilege

The tenant↔platform boundary is enforced via `requirePlatformAdmin`. Within the platform console, however, several write endpoints (`PATCH /admin/tenants/:id`, `PATCH /admin/flags/:key`, `POST /admin/impersonate`) only require authentication, not a specific platform role, so `platform_readonly`/`platform_support` can change tenant plan/status/trial and global feature flags — unlike pricing/plan/user endpoints which correctly gate on role. Within tenant scope, the invoices router lacks server-side role enforcement, so roles excluded client-side (e.g. `receptionist`) can create/alter/send invoices. See `.local/new_vulnerabilities/access-control-idor/`.

## Current Scan Guidance

- Verify tenant ownership of every caller-supplied foreign key (`client_id`, `vehicle_id`, `quotation_id`, `booking_id`) on invoice/job create+update before persisting, and scope the read-side joins to `tenant_id`.
- Add per-endpoint platform-role checks on `PATCH /admin/tenants/:id`, `PATCH /admin/flags/:key`, and `POST /admin/impersonate` (restrict to `platform_admin`).
- Enforce the invoice-module role policy server-side (not just in `web-app/src/lib/permissions.ts`).
- Bind Google OAuth `state`/nonce to the initiating browser (cookie/session) and verify it in the callback.
- Add per-tenant volume/size limits (and content-type/size enforcement) to `POST /storage/uploads/request-url`.
