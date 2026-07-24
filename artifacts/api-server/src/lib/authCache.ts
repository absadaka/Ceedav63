import { db, tenantsTable, usersTable, sessionsTable } from "@workspace/db";
import { eq, and, isNull, gt } from "drizzle-orm";

/**
 * Short-TTL in-memory caches for hot auth/tenant lookups.
 *
 * Every API request previously made 3-4 sequential DB round-trips
 * (session -> tenant -> user -> route-level tenant re-resolve). With the
 * database in a remote region (~165ms/round-trip) this added ~500-700ms
 * of latency to every request. These caches cut warm requests to zero
 * auth round-trips.
 *
 * TTL is deliberately short (30s) so security-relevant changes
 * (logout, suspension, deactivation) propagate quickly even without
 * explicit invalidation. Explicit invalidation hooks exist for logout
 * and tenant updates on the same process.
 */

const TTL_MS = 30_000;
const MAX_ENTRIES = 1_000;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

class TtlCache<T> {
  private map = new Map<string, CacheEntry<T>>();

  constructor(
    private ttlMs: number = TTL_MS,
    private maxEntries: number = MAX_ENTRIES,
  ) {}

  get(key: string): T | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.map.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T): void {
    if (this.map.size >= this.maxEntries) {
      // Evict oldest entry (Map preserves insertion order)
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    this.map.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }

  delete(key: string): void {
    this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }
}

export type TenantRow = typeof tenantsTable.$inferSelect;
export type UserRow = typeof usersTable.$inferSelect;

interface SessionInfo {
  userId: string;
  sessionExpiresAt: Date;
}

const tenantBySlugCache = new TtlCache<TenantRow>();
const sessionCache = new TtlCache<SessionInfo>();
const userCache = new TtlCache<UserRow>();

/* ─── Tenant ──────────────────────────────────────────────────────────── */

/**
 * Cached tenant lookup by slug. Returns the full tenant row or null.
 * Misses (unknown slugs) are NOT cached.
 */
export async function getCachedTenantBySlug(slug: string): Promise<TenantRow | null> {
  const hit = tenantBySlugCache.get(slug);
  if (hit) return hit;

  const [tenant] = await db
    .select()
    .from(tenantsTable)
    .where(eq(tenantsTable.slug, slug))
    .limit(1);

  if (!tenant) return null;
  tenantBySlugCache.set(slug, tenant);
  return tenant;
}

/** Drop a single tenant from the cache (call after updating that tenant). */
export function invalidateTenantSlug(slug: string): void {
  tenantBySlugCache.delete(slug);
}

/** Drop ALL tenants from the cache (call after admin-side tenant updates). */
export function invalidateAllTenants(): void {
  tenantBySlugCache.clear();
}

/* ─── Session ─────────────────────────────────────────────────────────── */

/**
 * Cached session lookup by token hash. Returns the user id if the session
 * exists and has not expired, otherwise null. Misses are NOT cached.
 */
export async function getCachedSessionUserId(tokenHash: string): Promise<string | null> {
  const hit = sessionCache.get(tokenHash);
  if (hit) {
    if (hit.sessionExpiresAt.getTime() > Date.now()) return hit.userId;
    sessionCache.delete(tokenHash);
    return null;
  }

  const now = new Date();
  const [session] = await db
    .select({
      user_id: sessionsTable.user_id,
      expires_at: sessionsTable.expires_at,
    })
    .from(sessionsTable)
    .where(
      and(
        eq(sessionsTable.token_hash, tokenHash),
        gt(sessionsTable.expires_at, now),
      ),
    )
    .limit(1);

  if (!session) return null;
  sessionCache.set(tokenHash, {
    userId: session.user_id,
    sessionExpiresAt: session.expires_at,
  });
  return session.user_id;
}

/** Drop a session from the cache (call on logout). */
export function invalidateSession(tokenHash: string): void {
  sessionCache.delete(tokenHash);
}

/**
 * Drop ALL sessions from the cache. Used on password reset, which revokes
 * every session for a user but only knows the user id (cache is keyed by
 * token hash). Rare event, so a full clear is acceptable.
 */
export function clearSessionCache(): void {
  sessionCache.clear();
}

/* ─── User ────────────────────────────────────────────────────────────── */

/**
 * Cached lookup of an active (non-deleted) user scoped to a tenant.
 * Returns the full user row or null. Misses are NOT cached.
 */
export async function getCachedTenantUser(
  userId: string,
  tenantId: string,
): Promise<UserRow | null> {
  const key = `${userId}:${tenantId}`;
  const hit = userCache.get(key);
  if (hit) return hit;

  const [user] = await db
    .select()
    .from(usersTable)
    .where(
      and(
        eq(usersTable.id, userId),
        eq(usersTable.tenant_id, tenantId),
        isNull(usersTable.deleted_at),
      ),
    )
    .limit(1);

  if (!user) return null;
  userCache.set(key, user);
  return user;
}

/** Drop all cached entries for a user (call after role/active changes). */
export function invalidateUser(userId: string, tenantId?: string): void {
  if (tenantId) {
    userCache.delete(`${userId}:${tenantId}`);
  } else {
    // Without a tenant id we cannot compute the key; clear everything.
    userCache.clear();
  }
}
