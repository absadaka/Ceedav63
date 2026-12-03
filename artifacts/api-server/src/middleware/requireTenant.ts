import { Request, Response, NextFunction } from "express";
import { createHash } from "crypto";
import { recordAccountActivity } from "../lib/accountActivity.js";
import {
  getCachedSessionUserId,
  getCachedTenantBySlug,
  getCachedTenantUser,
  invalidateTenantSlug,
} from "../lib/authCache.js";
import { db, tenantsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { TRIAL_EXPIRED_CODE, TRIAL_EXPIRED_MESSAGE, trialExpired, trialLockApplies } from "../lib/trialAccess.js";

export interface TenantContext {
  id: string;
  slug: string;
  name: string;
  status: string;
  currency: string;
  timezone: string;
  locale: string;
}

export interface UserContext {
  id: string;
  tenantId: string;
  role: string;
  email: string;
  name: string;
  isActive: boolean;
  avatarUrl?: string;
}

export interface AuthRequest extends Request {
  tenant?: TenantContext;
  user?: UserContext;
}

/**
 * Public API paths that do NOT require tenant membership.
 * Paths are relative to the /api mount point.
 */
function isPublicPath(path: string): boolean {
  // Exact matches
  if (path === "/healthz") return true;
  if (path === "/plans") return true;
  if (path === "/pricing-content") return true;
  if (path === "/stripe/webhook") return true;
  if (path === "/payment-success") return true;
  if (path === "/advance-success") return true;
  // Customer-facing approve/reject links from quotation emails —
  // secured by their own signed token (verifyQuoteActionToken), no session needed
  if (path === "/quotations/email-action") return true;

  // Prefix matches
  if (path.startsWith("/auth/")) return true;
  if (path.startsWith("/onboarding")) return true;
  if (path.startsWith("/tenants/")) return true;
  if (path.startsWith("/admin/")) return true;

  // Printable PDF views — opened in a new browser tab (no custom headers possible)
  if (path.endsWith("/pdf")) return true;

  // Object storage reads — loaded via <img> tags (no custom headers possible).
  // Access control is enforced per-object by its ACL policy (public/owner).
  if (path.startsWith("/storage/objects/")) return true;
  if (path.startsWith("/storage/public-objects/")) return true;

  return false;
}

/**
 * Core middleware: validates tenant parameter and user membership via session token.
 *
 * 1. Checks if tenant slug is present (query param for GET/DELETE, body for POST/PUT/PATCH)
 * 2. Validates x-session-token against the sessions table
 * 3. Verifies the tenant exists and is not suspended
 * 4. Verifies the user is a member of that tenant
 * 5. Attaches tenant and user context to the request for downstream handlers
 */
export async function requireTenant(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // 1. Extract tenant slug from query param (GET/DELETE) or body (POST/PUT/PATCH)
    const tenantSlug =
      (req.query["tenant"] as string | undefined) ||
      (req.body?.tenant as string | undefined);

    if (!tenantSlug || typeof tenantSlug !== "string") {
      res.status(400).json({
        error: "Missing tenant parameter. Add ?tenant=<slug> to your request.",
      });
      return;
    }

    // 2. Validate session token from x-session-token header
    const rawToken = req.headers["x-session-token"] as string | undefined;
    if (!rawToken) {
      res.status(401).json({
        error: "Not authenticated. Please sign in.",
      });
      return;
    }

    const tokenHash = createHash("sha256").update(rawToken).digest("hex");

    // 2+3. Session and tenant lookups are independent — run them in
    // parallel (each is cached with a short TTL, see lib/authCache.ts).
    const [userId, tenant] = await Promise.all([
      getCachedSessionUserId(tokenHash),
      getCachedTenantBySlug(tenantSlug),
    ]);

    if (!userId) {
      res.status(401).json({
        error: "Session expired. Please sign in again.",
      });
      return;
    }

    if (!tenant || tenant.deleted_at) {
      res.status(404).json({ error: "Tenant not found." });
      return;
    }
    if (tenant.status === "suspended") {
      res.status(403).json({
        error: "This workshop account has been suspended.",
      });
      return;
    }

    // 4. Verify user belongs to tenant (cached)
    const user = await getCachedTenantUser(userId, tenant.id);

    if (!user) {
      res.status(403).json({
        error: "You are not authorized to access this workshop.",
      });
      return;
    }
    if (!user.is_active) {
      res.status(403).json({
        error: "Your account has been deactivated. Contact your administrator.",
      });
      return;
    }
    if (user.password_change_required) {
      res.status(403).json({ error: "Set your own password before accessing your workshop.", code: "password_setup_required" });
      return;
    }
    if (trialLockApplies(req.method, req.path) && trialExpired(tenant)) {
      // The cached row may predate a payment or a trial extension on another
      // instance; confirm against the database before refusing the change.
      const [fresh] = await db.select({
        status: tenantsTable.status,
        trial_ends_at: tenantsTable.trial_ends_at,
        stripe_subscription_status: tenantsTable.stripe_subscription_status,
      }).from(tenantsTable).where(eq(tenantsTable.id, tenant.id)).limit(1);
      if (!fresh || trialExpired(fresh)) {
        res.status(402).json({ error: TRIAL_EXPIRED_MESSAGE, code: TRIAL_EXPIRED_CODE });
        return;
      }
      invalidateTenantSlug(tenant.slug);
    }
    await recordAccountActivity(user.id, tokenHash);

    // 5. Attach to request for downstream handlers
    req.tenant = {
      id: tenant.id,
      slug: tenant.slug,
      name: tenant.name,
      status: tenant.status,
      currency: tenant.currency,
      timezone: tenant.timezone,
      locale: tenant.locale,
    };
    req.user = {
      id: user.id,
      tenantId: user.tenant_id as string,
      role: user.role,
      email: user.email,
      name: user.name,
      isActive: user.is_active,
      avatarUrl: user.avatar_url ?? undefined,
    };

    next();
  } catch (err) {
    console.error("[requireTenant] error:", err);
    res.status(500).json({ error: "Internal server error." });
  }
}

/**
 * Wrapper that skips tenant validation for public endpoints.
 */
export function tenantMiddleware(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void | Promise<void> {
  // An authenticated caller must not bypass role checks on public signed PDF
  // routes by also supplying a bearer document token.
  if (isPublicPath(req.path) && !(req.path.endsWith("/pdf") && req.headers["x-session-token"])) {
    return next();
  }
  return requireTenant(req, res, next);
}
