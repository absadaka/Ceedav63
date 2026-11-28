---
name: API auth cache
description: Remote-database latency tradeoff and shared-storage revocation requirements
---

Tenant and user lookups can be cached, but session revocation must be checked against shared storage on protected requests.

**Why:** Supabase is remote from the app server, so sequential lookups add substantial latency. However, local-only session caches let revoked or demoted accounts retain privileges on a different autoscale instance; immediate revocation takes priority over eliminating that lookup.

**How to apply:**
- New route code needing a tenant by slug must use `getCachedTenantBySlug`, never a fresh `db.select` on `tenantsTable.slug`.
- Any mutation of sessions, tenants, or users must invalidate: `invalidateSession` (logout), `clearSessionCache` (password reset — cache is keyed by token hash, reset only knows user id), `invalidateTenantSlug`/`invalidateAllTenants` (tenant updates), `invalidateUser` (role/status/delete/re-invite).
- Security-relevant role/status/removal changes must revoke sessions in shared storage, not rely solely on local cache invalidation.
- Keep independent database work parallel and preserve tenant/user caching where safe; do not reintroduce local-only session authorization as a latency optimization.
