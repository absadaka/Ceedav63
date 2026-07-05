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
- **Highest-risk areas:** custom auth/session handling in `routes/auth.ts`, `routes/admin.ts`, `middleware/requireTenant.ts`; tenant management in `routes/team.ts` and `routes/settings.ts`; public support and document routes in `routes/support.ts`, `routes/invoices.ts`, `routes/quotations.ts`, `routes/paymentSuccess.ts`, `routes/advanceSuccess.ts`; object storage in `routes/storage.ts` and `lib/objectStorage.ts`
- **Public vs authenticated vs admin surfaces:** public routes are carved out by `tenantMiddleware()` in `middleware/requireTenant.ts`; platform routes are mounted through `routes/admin.ts`; tenant routes rely on `requireTenant`
- **Dev-only areas:** `artifacts/mockup-sandbox/` is out of scope for production unless separately deployed

## Threat Categories

### Spoofing

The project currently relies on application-managed identity across tenant and platform surfaces. Every protected API endpoint must require a credential that is not guessable, forgeable, or replayable from client-controlled storage alone. Public bootstrap and login flows must not reveal enough information to let an attacker assume another identity.

### Tampering

Tenant and platform mutations include team management, business settings, billing/contact configuration, support messages, and status transitions. The server must derive the acting principal from authenticated context, validate that the principal is allowed to perform the action, and reject client-supplied actor identifiers when those affect audit trails or authorization.

### Information Disclosure

The API returns customer, vehicle, invoice, quotation, and support data, and the storage layer serves uploaded objects. Tenant isolation must hold for every response, printable view, and object read. Public endpoints must not expose private documents, internal notes, integration secrets, or platform data.

### Denial of Service

Publicly reachable endpoints that mint resources or trigger expensive work — especially onboarding, presigned uploads, email/SMS/payment helpers, and object storage operations — must resist anonymous abuse. Unauthenticated callers must not be able to create durable storage or force costly downstream actions without a business need.

### Elevation of Privilege

This codebase has strong tenant-admin and platform-admin boundaries. Tenant members must not be able to grant themselves management capabilities, edit integration settings, or impersonate higher-privilege users. Platform-admin bootstrapping, impersonation, and role management must not be reachable through weak session semantics or public setup endpoints.

## Current Scan Guidance

- Treat any route that accepts `x-user-id`, `x-admin-id`, or body/query-supplied `user_id` as a primary authentication risk until the application adopts server-issued session credentials.
- Re-check every public-path bypass in `tenantMiddleware()`, especially `/support/*` and `*/pdf`, for unauthorized data exposure or state-changing behavior.
- Re-check manager/admin-only UI modules against their backing API routes; this codebase repeatedly uses client-side visibility controls without matching server-side authorization.
- Re-check storage flows to ensure ACL helpers are actually invoked on both upload and download paths rather than existing unused in helper libraries.
