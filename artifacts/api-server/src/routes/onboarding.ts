import { Router } from "express";
import { scryptSync, randomBytes } from "crypto";
import { db, tenantsTable, usersTable, catalogItemsTable, planCatalogTable, tenantShopCategoriesTable, auditLogsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { queueVerificationEmail, kickVerificationEmailDelivery } from "../services/verificationEmails.js";
import { onboardingLimiter } from "../middleware/rateLimit.js";
import { isUniqueViolation } from "../lib/seqInsert.js";
import { parseSignupCategories } from "../services/workshopCategories.js";
import { defaultSignupPlan, SIGNUP_TEAM_SIZES, signupTrialDeadline } from "../lib/signupTrial.js";
import { RegisterWorkshopBody } from "@workspace/api-zod";
import { catalogIdentity, starterCatalog } from "@workspace/api-zod/starter-catalog";

const router = Router();

/* ─────────────────────────────────────────────────────────────────────────
   TYPES
───────────────────────────────────────────────────────────────────────── */

export type ShopType =
  | "auto_mechanical"
  | "body_fixing"
  | "tires"
  | "electrical_battery"
  | "auto_care";

interface ServiceItem {
  name: string;
  type: "labour" | "part" | "consumable" | "package";
  unit_price: string;
  duration_min: number;
  sku?: string;
  description?: string;
}

interface OnboardingPayload {
  owner: {
    name: string;
    email: string;
    password: string;
  };
  shop: {
    name: string;
    type?: ShopType;
    categories?: unknown;
    phone?: string;
    address?: string;
    country: string;
    workers?: number;
    technicians?: number;
    team_size?: string;
  };
  locale: {
    currency: string;
    timezone: string;
    locale: string;
  };
  services: ServiceItem[];
  plan?: string; // Optional legacy plan_key; current signup has no plan selection.

  logo_base64?: string;
}

/* ─────────────────────────────────────────────────────────────────────────
   HELPERS
───────────────────────────────────────────────────────────────────────── */

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/[\s]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
}

async function uniqueSlug(base: string, tx: Parameters<Parameters<typeof db.transaction>[0]>[0]): Promise<string> {
  let slug = slugify(base) || "workshop";
  let attempt = 0;
  while (true) {
    const candidate = attempt === 0 ? slug : `${slug}-${attempt}`;
    const existing = await tx
      .select({ id: tenantsTable.id })
      .from(tenantsTable)
      .where(eq(tenantsTable.slug, candidate))
      .limit(1);
    if (existing.length === 0) return candidate;
    attempt++;
    if (attempt > 99) return `${slug}-${Date.now()}`;
  }
}

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

async function retryTenantSlugConflict<T>(create: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await create();
    } catch (err) {
      // Drizzle wraps the PostgreSQL error in cause. Retry only this exact
      // constraint, never owner-email or catalog uniqueness failures.
      let error: unknown = err;
      let slugConflict = false;
      for (let depth = 0; error && typeof error === "object" && depth < 4; depth++) {
        const pgError = error as { code?: string; constraint?: string; cause?: unknown };
        if (pgError.code === "23505" && pgError.constraint === "tenants_slug_unique") {
          slugConflict = true;
          break;
        }
        error = pgError.cause;
      }
      if (!slugConflict || attempt >= 5) throw err;
      // The failed transaction has rolled back. A fresh one sees the winning
      // tenant and uniqueSlug chooses the next available suffix.
    }
  }
}

/* ─────────────────────────────────────────────────────────────────────────
   POST /api/onboarding
───────────────────────────────────────────────────────────────────────── */

router.post("/onboarding", onboardingLimiter, async (req, res) => {
  const body = req.body as OnboardingPayload;

  /* ── Validate required fields ──────────────────────────────────────── */
  const { owner, shop, locale, services, plan } = body;

  if (!owner?.name || !owner?.email || !owner?.password) {
    return res.status(400).json({ error: "owner.name, owner.email, and owner.password are required" });
  }
  if (!shop?.name) {
    return res.status(400).json({ error: "shop.name is required" });
  }
  if (shop.team_size !== undefined && !SIGNUP_TEAM_SIZES.includes(shop.team_size as typeof SIGNUP_TEAM_SIZES[number])) {
    return res.status(400).json({ error: "Choose a valid team size." });
  }
  let categories;
  try { categories = parseSignupCategories(shop); }
  catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : "Invalid workshop categories." });
  }
  // Only new-tenant creation seeds defaults. Explicit edits/empty catalogues are authoritative.
  let catalogServices: ServiceItem[];
  try {
    // Older clients omitted duration; it has never been a persisted catalogue field.
    const input = Array.isArray(services) ? services.map(item => (
      item && typeof item === "object" ? { ...item, duration_min: item.duration_min ?? 0 } : item
    )) : services;
    const parsed = RegisterWorkshopBody.shape.services.safeParse(input);
    if (!parsed.success) throw new Error("Check the names, types and prices in your starter catalogue.");
    const items = parsed.data ?? starterCatalog(categories, locale?.currency ?? "AED");
    if (items.length > 300 || items.some(item => !item.name.trim() ||
      !/^\d{1,10}(\.\d{1,2})?$/.test(item.unit_price))) {
      throw new Error("Each catalogue item needs a name and a valid non-negative price with at most two decimals.");
    }
    catalogServices = [...new Map(items.map(item => [catalogIdentity(item), item])).values()];
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : "Invalid starter catalogue." });
  }
  if (owner.password.length < 8) {
    return res.status(400).json({ error: "Password must be at least 8 characters" });
  }

  /* ── Check email not already taken ────────────────────────────────── */
  const existingUser = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(eq(usersTable.email, owner.email.toLowerCase().trim()))
    .limit(1);

  if (existingUser.length > 0) {
    return res.status(409).json({ error: "An account with this email already exists" });
  }

  /* Existing clients may still send a catalog key. New signup selects a
     full-access trial on the server without showing prices or requiring Stripe. */
  const activePlans = await db.select().from(planCatalogTable)
    .where(eq(planCatalogTable.is_active, true));
  const catalogPlan = plan
    ? activePlans.find(candidate => candidate.plan_key === plan)
    : defaultSignupPlan(activePlans);
  if (!catalogPlan) return res.status(plan ? 400 : 503).json({
    error: plan ? `Unknown plan: ${plan}` : "Workshop trials are temporarily unavailable. Please try again shortly.",
  });
  const planKey = catalogPlan.plan_key;

  // Hash before opening the transaction so CPU work doesn't hold a connection.
  const passwordHash = hashPassword(owner.password);
  let created: { tenant: typeof tenantsTable.$inferSelect; user: typeof usersTable.$inferSelect };
  try {
    created = await retryTenantSlugConflict(() => db.transaction(async (tx) => {
      const slug = await uniqueSlug(shop.name, tx);

      /* ── Create tenant ─────────────────────────────────────────────── */
      const [tenant] = await tx
        .insert(tenantsTable)
        .values({
          slug,
          name: shop.name,
          plan: planKey,
          status: "trial",
          timezone: locale?.timezone ?? "Asia/Dubai",
          currency: locale?.currency ?? "AED",
          locale: locale?.locale ?? "en",
          country: shop.country ?? "AE",
          phone: shop.phone,
          email: owner.email.toLowerCase().trim(),
          address: shop.address,
          trial_ends_at: signupTrialDeadline(),
        })
        .returning();

      /* ── Create owner user ─────────────────────────────────────────── */
      await tx.insert(tenantShopCategoriesTable).values(categories.map(category_key => ({
        tenant_id: tenant.id, category_key,
      })));

      const [user] = await tx
        .insert(usersTable)
        .values({
          tenant_id: tenant.id,
          email: owner.email.toLowerCase().trim(),
          name: owner.name.trim(),
          role: "owner",
          password_hash: passwordHash,
          is_active: true,
          email_verified: false,
        })
        .returning();

      if (shop.team_size !== undefined) {
        await tx.insert(auditLogsTable).values({
          tenant_id: tenant.id, user_id: user.id,
          action: "workshop.signup", resource: "workshop", resource_id: tenant.id,
          meta: { team_size: shop.team_size },
        });
      }

      /* ── Seed service catalog ──────────────────────────────────────── */
      if (catalogServices.length > 0) {
        const catalogValues = catalogServices.map((svc, i) => ({
          tenant_id: tenant.id,
          type: svc.type ?? ("labour" as const),
          sku: svc.sku ?? `SVC-${String(i + 1).padStart(3, "0")}`,
          name: svc.name,
          description: svc.description,
          unit: "each",
          unit_price: svc.unit_price,
          taxable: true,
          is_active: true,
          created_by: user.id,
        }));

        await tx.insert(catalogItemsTable).values(catalogValues);
      }

      await queueVerificationEmail(tx, user.id, user.email, user.name, tenant.id, tenant.name, tenant.slug);
      return { tenant, user };
    }));
  } catch (err) {
    // The preflight email lookup can race another signup. Check only after
    // rollback, when the winning account is visible and our tenant is gone.
    if (isUniqueViolation(err)) {
      const [existing] = await db
        .select({ id: usersTable.id })
        .from(usersTable)
        .where(eq(usersTable.email, owner.email.toLowerCase().trim()))
        .limit(1);
      if (existing) {
        return res.status(409).json({ error: "An account with this email already exists" });
      }
    }
    throw err;
  }
  const { tenant, user } = created;

  // External notifications must only start after the transaction commits.
  kickVerificationEmailDelivery(user.id);

  return res.status(201).json({
    success: true,
    slug: tenant.slug,
    tenantId: tenant.id,
    userId: user.id,
    redirectTo: `/dashboard?tenant=${tenant.slug}`,
  });
});

export default router;
