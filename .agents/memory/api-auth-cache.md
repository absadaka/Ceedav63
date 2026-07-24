---
name: API auth cache
description: In-memory 30s-TTL caches for session/tenant/user lookups in api-server; invalidation rules for mutations
---

The api-server has short-TTL (30s) in-memory caches (`lib/authCache.ts`) for the three hot auth lookups: session by token hash, tenant by slug, tenant-user. The tenant middleware and every route-level `resolveTenant`/`getTenant` helper go through them.

**Why:** The Supabase database is in eu-west-1, far from the app server — each DB round-trip costs ~165ms. Before caching, every API request made 4+ sequential auth round-trips (~900ms floor per request). Caching + parallelizing cut warm requests to ~170–340ms.

**How to apply:**
- New route code needing a tenant by slug must use `getCachedTenantBySlug`, never a fresh `db.select` on `tenantsTable.slug`.
- Any mutation of sessions, tenants, or users must invalidate: `invalidateSession` (logout), `clearSessionCache` (password reset — cache is keyed by token hash, reset only knows user id), `invalidateTenantSlug`/`invalidateAllTenants` (tenant updates), `invalidateUser` (role/status/delete/re-invite).
- Accepted tradeoff: suspension/deactivation propagate within ≤30s across autoscale instances (per-instance caches, no cross-instance invalidation).
- Don't move latency-sensitive work to per-request DB lookups; each round-trip is ~165ms until the DB is migrated closer to the app.
