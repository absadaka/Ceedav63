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
- **API to PostgreSQL** — application code enforces tenant isolation and role checks before database access.
- **API to object storage** — uploaded objects and presigned URLs must be scoped to the authenticated principal and object ACLs must be enforced on reads.
- **Public internet to public endpoints** — onboarding, OAuth, payment callbacks, health, printable documents, and any explicitly public route must not expose authenticated data or privileged state transitions.

## Scan Anchors

- **Production entry points:** `artifacts/api-server/src/app.ts`, `artifacts/api-server/src/routes/`, `artifacts/web-app/src/main.tsx`, `artifacts/admin-console/src/hooks/useAdminAuth.tsx`, `artifacts/technician/lib/api.ts`
- **Highest-risk areas:** `routes/team.ts` (invite flow), `routes/quotations.ts` (line items and advance payments), `routes/invoices.ts` (line items and payments), `routes/auth.ts` (no rate limiting); `lib/docToken.ts` and `services/email.ts` (signing secret fallbacks)
- **Confirmed clean areas:** `requireTenant` middleware, `requirePlatformAdmin`, primary record lookups (all properly scoped to `tenant_id`), admin session cookie verification
- **Public vs authenticated vs admin surfaces:** public routes carved out by `isPublicPath()` in `middleware/requireTenant.ts`; platform routes through `routes/admin.ts`; tenant routes require `requireTenant`
- **Dev-only areas:** `artifacts/mockup-sandbox/` is out of scope for production unless separately deployed

## Threat Categories

### Spoofing

The project relies on application-managed identity across tenant and platform surfaces. The `requireTenant` middleware correctly validates session tokens and tenant membership before attaching `req.user` and `req.tenant`. The admin console uses HMAC-signed HttpOnly cookies (`ADMIN_SESSION_COOKIE`). The key risk is the `ADMIN_SESSION_SECRET` fallback to an ephemeral random key on startup — if the env var is unset, all admin sessions are lost on any restart/autoscale event.

### Tampering

Several financial mutation endpoints lack correct tenant isolation on their write clauses:
- `DELETE /quotations/:id/advance/:aid` performs no authorization check — any authenticated user can delete any advance payment by UUID.
- `PUT/DELETE /quotations/:id/lines/:lid` and `DELETE /invoices/:id/lines/:lineId` do not verify the parent record belongs to the caller's tenant.
- `POST /team/invite` with a `name` field performs a global user-table lookup that can overwrite active users from other tenants.
All API mutations must scope their SQL WHERE clauses to `eq(table.tenant_id, req.tenant.id)`.

### Information Disclosure

The primary record lookups (invoices, quotations, bookings, clients, team) are correctly scoped to `tenant_id` — cross-tenant reads on core records are prevented. PDF views require `verifyDocToken` (HMAC-signed, 15-minute TTL). Object storage reads on `/storage/objects/*` enforce per-object ACL policies.

The `lib/docToken.ts` `getSecret()` falls back to `DATABASE_URL` if `SESSION_SECRET` is absent, and `services/email.ts` falls back to `RESEND_API_KEY`. Both cases are silent (no startup error), creating a key-confusion risk.

### Denial of Service

No rate limiting is applied anywhere. The login endpoint (`POST /api/auth/login`), password reset (`POST /api/auth/forgot-password`), email check (`POST /api/auth/check-email`), and tenant onboarding (`POST /api/onboarding`) are all unlimited on the public production domain. `express-rate-limit` or an equivalent must be applied, especially to auth and onboarding endpoints.

### Elevation of Privilege

The admin and platform boundaries are correctly enforced via `requirePlatformAdmin` and the HMAC session cookie chain. Within tenant scope, several authorization gaps exist:
- Any tenant member (including `technician`) can void invoices, record payments, or delete payment records — no role check guards these endpoints.
- An admin can reassign any user account across tenant boundaries via the invite flow.
- Role-change and soft-delete UPDATE clauses are missing `tenant_id` scope (defense-in-depth gap).

## Current Scan Guidance

- Scope all SQL write operations to `eq(table.tenant_id, req.tenant.id)` — every SELECT/check already does this but several UPDATE/DELETE do not.
- Add `express-rate-limit` to auth, onboarding, and email-trigger endpoints immediately.
- Set `SESSION_SECRET` as a dedicated high-entropy value; remove the `DATABASE_URL` and `RESEND_API_KEY` fallbacks or make the absence a startup-time hard failure.
- The `POST /team/invite` soft-delete reuse path must filter by `tenant_id` AND verify the record is actually deleted before overwriting it.
- Add role guards (owner/admin/cashier minimum) to invoice void, payment record, and payment delete endpoints.
