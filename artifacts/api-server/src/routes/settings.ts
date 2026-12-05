import { Router } from "express";
import { db } from "@workspace/db";
import { getCachedTenantBySlug, invalidateTenantSlug } from "../lib/authCache.js";
import {
  tenantsTable, tenantSettingsTable, integrationsTable, catalogItemsTable,
  planCatalogTable,
} from "@workspace/db/schema";
import { eq, and, asc, inArray, sql } from "drizzle-orm";
import { UpdateFeedbackAlertSettingsBody } from "@workspace/api-zod";
import type { AuthRequest } from "../middleware/requireTenant.js";
import type { Response } from "express";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { readPricingContent } from "../lib/pricingContent";
import { pricingReadCache } from "../lib/pricingReadCache";

const router = Router();

/* ─── helpers ─────────────────────────────────────────────────────────── */

async function getTenant(slug: string) {
  return getCachedTenantBySlug(slug);
}

async function getOrCreateSettings(tenantId: string) {
  const [existing] = await db
    .select()
    .from(tenantSettingsTable)
    .where(eq(tenantSettingsTable.tenant_id, tenantId))
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(tenantSettingsTable)
    .values({ tenant_id: tenantId })
    .returning();
  return created;
}

/**
 * Asserts that the authenticated user has manager-level access (owner or admin).
 * Returns true if allowed, false if a 403 response was already sent.
 */
function assertManager(req: AuthRequest, res: Response): boolean {
  const role = req.user?.role;
  if (role !== "owner" && role !== "admin") {
    res.status(403).json({ error: "Manager access required." });
    return false;
  }
  return true;
}

/* ─── GET /plans (public) ──────────────────────────────────────────────── */
router.get("/pricing-content", async (_req, res) => {
  res.json(await pricingReadCache.read("content", readPricingContent));
});

router.get("/plans", async (req, res) => {
  const country = typeof req.query.country === "string" ? req.query.country.toUpperCase().trim() : null;

  const allPlans = await pricingReadCache.read("plans", async () => db
    .select()
    .from(planCatalogTable)
    .where(eq(planCatalogTable.is_active, true))
    .orderBy(asc(planCatalogTable.sort_order)));
  // Filter a single cached catalog rather than creating an unbounded cache
  // entry for every user-supplied country string.
  const plans = country
    ? allPlans.filter(p => p.visible_countries?.length === 0 || p.visible_countries?.includes(country))
    : allPlans;

  return res.json({
    plans: plans.map((p) => ({
      plan_key:          p.plan_key,
      name:              p.name,
      monthly_price:     p.monthly_price ? Number(p.monthly_price) : null,
      annual_price:      p.annual_price ? Number(p.annual_price) : null,
      description:       p.description,
      features:          p.features as string[],
      badge:             p.badge,
       stripe_currency:   p.stripe_currency,
       has_monthly_price: Boolean(p.stripe_monthly_price_id),
       has_annual_price:  Boolean(p.stripe_annual_price_id),
      monthly_job_limit: p.monthly_job_limit,
      is_trial:          p.is_trial,
      visible_countries: p.visible_countries,
    })),
  });
});

/* ─── GET /settings ────────────────────────────────────────────────────── */

router.get("/settings", async (req: AuthRequest, res) => {
  if (!assertManager(req, res)) return;

  const slug = req.query.tenant as string;
  if (!slug) return res.status(400).json({ error: "tenant required" });

  const tenant = await getTenant(slug);
  if (!tenant) return res.status(404).json({ error: "Tenant not found" });

  const settings = await getOrCreateSettings(tenant.id);

  const integrations = await db
    .select()
    .from(integrationsTable)
    .where(eq(integrationsTable.tenant_id, tenant.id));

  const integrationMap: Record<string, object> = {};
  for (const intg of integrations) {
    if (intg.type === "sms") continue; // Preserve historical settings without offering SMS.
    const cfg = (intg.config ?? {}) as Record<string, string>;
    integrationMap[intg.type] = {
      enabled: intg.enabled,
      ...maskSecrets(cfg),
    };
  }

  return res.json({
    tenant: {
      id:          tenant.id,
      name:        tenant.name,
      slug:        tenant.slug,
      phone:       tenant.phone,
      email:       tenant.email,
      address:     tenant.address,
      country:     tenant.country,
      currency:    tenant.currency,
      timezone:    tenant.timezone,
      locale:      tenant.locale,
      logo_url:    tenant.logo_url,
      vat_number:  tenant.vat_number,
      plan:        tenant.plan,
      status:      tenant.status,
      trial_ends_at: tenant.trial_ends_at,
       stripe_customer_id: tenant.stripe_customer_id,
       stripe_subscription_id: tenant.stripe_subscription_id,
       stripe_subscription_status: tenant.stripe_subscription_status,
       stripe_cancel_at_period_end: tenant.stripe_cancel_at_period_end,
       stripe_current_period_end: tenant.stripe_current_period_end,
    },
    settings,
    integrations: integrationMap,
  });
});

/* ─── PUT /settings/logo — finalize an uploaded logo ───────────────────── */

router.put("/settings/logo", async (req: AuthRequest, res) => {
  if (!assertManager(req, res)) return;

  const slug = req.query.tenant as string;
  if (!slug) return res.status(400).json({ error: "tenant required" });

  const tenant = await getTenant(slug);
  if (!tenant) return res.status(404).json({ error: "Tenant not found" });

  const { logoPath } = req.body ?? {};
  if (!logoPath || typeof logoPath !== "string") {
    return res.status(400).json({ error: "logoPath required" });
  }
  // Only accept the two shapes produced by our own upload flow: the signed
  // GCS upload URL or an already-normalized "/objects/<id>" path. Reject
  // anything else (including path traversal) before it reaches the storage
  // layer. Ownership itself is enforced by tryClaimObjectEntityAclPolicy,
  // which refuses to re-claim objects owned by another tenant.
  const isUploadUrl = logoPath.startsWith("https://storage.googleapis.com/");
  const isObjectPath = logoPath.startsWith("/objects/");
  if ((!isUploadUrl && !isObjectPath) || logoPath.includes("..")) {
    return res.status(400).json({ error: "Invalid logoPath" });
  }

  try {
    const objectStorage = new ObjectStorageService();
    // Claim the freshly uploaded object for this tenant and make it publicly
    // readable — the logo appears on customer-facing emails, PDFs and pages.
    const normalizedPath = await objectStorage.tryClaimObjectEntityAclPolicy(logoPath, {
      owner: tenant.id,
      visibility: "public",
    });
    // normalizedPath is "/objects/<id>" — served at /api/storage/objects/<id>
    const logoUrl = normalizedPath.replace(/^\/objects\//, "/api/storage/objects/");

    await db
      .update(tenantsTable)
      .set({ logo_url: logoUrl, updated_at: new Date() })
      .where(eq(tenantsTable.id, tenant.id));

    invalidateTenantSlug(slug);
    return res.json({ logo_url: logoUrl });
  } catch (e: any) {
    console.error("PUT /settings/logo", e);
    return res.status(500).json({ error: "Failed to save logo" });
  }
});

/* ─── PATCH /settings/business ─────────────────────────────────────────── */

router.patch("/settings/business", async (req: AuthRequest, res) => {
  if (!assertManager(req, res)) return;

  const slug = req.query.tenant as string;
  if (!slug) return res.status(400).json({ error: "tenant required" });

  const tenant = await getTenant(slug);
  if (!tenant) return res.status(404).json({ error: "Tenant not found" });

  const {
    name, phone, email, address, country, currency, timezone, locale,
    logo_url, vat_number, website, maps_url,
    distance_unit, language,
    social_facebook, social_instagram, social_twitter,
    social_linkedin, social_tiktok, social_youtube,
  } = req.body;

  await db
    .update(tenantsTable)
    .set({
      ...(name       !== undefined && { name }),
      ...(phone      !== undefined && { phone }),
      ...(email      !== undefined && { email }),
      ...(address    !== undefined && { address }),
      ...(country    !== undefined && { country }),
      ...(currency   !== undefined && { currency }),
      ...(timezone   !== undefined && { timezone }),
      ...(locale     !== undefined && { locale }),
      ...(logo_url   !== undefined && { logo_url }),
      ...(vat_number !== undefined && { vat_number }),
      updated_at: new Date(),
    })
    .where(eq(tenantsTable.id, tenant.id));

  invalidateTenantSlug(slug);

  await getOrCreateSettings(tenant.id);
  await db
    .update(tenantSettingsTable)
    .set({
      ...(website          !== undefined && { website }),
      ...(maps_url         !== undefined && { maps_url }),
      ...(distance_unit    !== undefined && { distance_unit }),
      ...(language         !== undefined && { language }),
      ...(social_facebook  !== undefined && { social_facebook }),
      ...(social_instagram !== undefined && { social_instagram }),
      ...(social_twitter   !== undefined && { social_twitter }),
      ...(social_linkedin  !== undefined && { social_linkedin }),
      ...(social_tiktok    !== undefined && { social_tiktok }),
      ...(social_youtube   !== undefined && { social_youtube }),
      updated_at: new Date(),
    })
    .where(eq(tenantSettingsTable.tenant_id, tenant.id));

  return res.json({ ok: true });
});

/* ─── PATCH /settings/hours ─────────────────────────────────────────────── */

router.patch("/settings/hours", async (req: AuthRequest, res) => {
  if (!assertManager(req, res)) return;

  const slug = req.query.tenant as string;
  if (!slug) return res.status(400).json({ error: "tenant required" });

  const tenant = await getTenant(slug);
  if (!tenant) return res.status(404).json({ error: "Tenant not found" });

  const { office_hours } = req.body;
  if (!office_hours) return res.status(400).json({ error: "office_hours required" });

  await getOrCreateSettings(tenant.id);
  await db
    .update(tenantSettingsTable)
    .set({ office_hours, updated_at: new Date() })
    .where(eq(tenantSettingsTable.tenant_id, tenant.id));

  return res.json({ ok: true });
});

/* ─── PATCH /settings/sales ─────────────────────────────────────────────── */

router.patch("/settings/sales", async (req: AuthRequest, res) => {
  if (!assertManager(req, res)) return;

  const slug = req.query.tenant as string;
  if (!slug) return res.status(400).json({ error: "tenant required" });

  const tenant = await getTenant(slug);
  if (!tenant) return res.status(404).json({ error: "Tenant not found" });

  const {
    default_tax_pct, invoice_notes, quote_validity_days,
    payment_terms, auto_invoice, show_cost_on_quote,
  } = req.body;

  await getOrCreateSettings(tenant.id);
  await db
    .update(tenantSettingsTable)
    .set({
      ...(default_tax_pct      !== undefined && { default_tax_pct: String(default_tax_pct) }),
      ...(invoice_notes        !== undefined && { invoice_notes }),
      ...(quote_validity_days  !== undefined && { quote_validity_days: Number(quote_validity_days) }),
      ...(payment_terms        !== undefined && { payment_terms }),
      ...(auto_invoice         !== undefined && { auto_invoice: Boolean(auto_invoice) }),
      ...(show_cost_on_quote   !== undefined && { show_cost_on_quote: Boolean(show_cost_on_quote) }),
      updated_at: new Date(),
    })
    .where(eq(tenantSettingsTable.tenant_id, tenant.id));

  return res.json({ ok: true });
});

/* ─── PATCH /settings/reporting ─────────────────────────────────────────── */

router.patch("/settings/reporting", async (req: AuthRequest, res) => {
  if (!assertManager(req, res)) return;

  const slug = req.query.tenant as string;
  if (!slug) return res.status(400).json({ error: "tenant required" });

  const tenant = await getTenant(slug);
  if (!tenant) return res.status(404).json({ error: "Tenant not found" });

  const { fiscal_year_start } = req.body;

  await getOrCreateSettings(tenant.id);
  await db
    .update(tenantSettingsTable)
    .set({
      ...(fiscal_year_start !== undefined && { fiscal_year_start }),
      updated_at: new Date(),
    })
    .where(eq(tenantSettingsTable.tenant_id, tenant.id));

  return res.json({ ok: true });
});

/* ─── PATCH /settings/comms ─────────────────────────────────────────────── */

router.patch("/settings/feedback-alerts", async (req: AuthRequest, res): Promise<void> => {
  if (!assertManager(req, res) || !req.user) return;
  const input = UpdateFeedbackAlertSettingsBody.safeParse(req.body);
  if (!input.success) { res.status(400).json({ error: "Choose an alert switch and a whole-number threshold from 1 to 5." }); return; }
  await getOrCreateSettings(req.user.tenantId);
  await db.update(tenantSettingsTable).set({
    notifications: sql`${tenantSettingsTable.notifications} || ${JSON.stringify({ feedback_alert: input.data })}::jsonb`,
    updated_at: new Date(),
  }).where(eq(tenantSettingsTable.tenant_id, req.user.tenantId));
  res.json({ ok: true });
});

router.patch("/settings/comms", async (req: AuthRequest, res) => {
  if (!assertManager(req, res)) return;

  const slug = req.query.tenant as string;
  if (!slug) return res.status(400).json({ error: "tenant required" });

  const tenant = await getTenant(slug);
  if (!tenant) return res.status(404).json({ error: "Tenant not found" });

  const { email_from_name, email_reply_to, notifications } = req.body;

  // Light validation for notifications shape
  let notifPayload: object | undefined;
  if (notifications !== undefined) {
    if (typeof notifications !== "object" || notifications === null || Array.isArray(notifications)) {
      return res.status(400).json({ error: "notifications must be an object" });
    }
    const allowedEvents = new Set(["booking_confirmation", "booking_received", "booking_rescheduled", "booking_cancelled", "vehicle_ready", "delivery_thank_you", "job_status", "invoice", "quote", "reminder"]);
    const allowedChannels = new Set(["email", "whatsapp"]);
    const cleaned: Record<string, Record<string, boolean>> = {};
    for (const [evt, chs] of Object.entries(notifications)) {
      if (!allowedEvents.has(evt) || typeof chs !== "object" || chs === null) continue;
      cleaned[evt] = {};
      for (const [ch, v] of Object.entries(chs as Record<string, unknown>)) {
        if (allowedChannels.has(ch)) cleaned[evt][ch] = Boolean(v);
      }
    }
    notifPayload = cleaned;
  }

  await getOrCreateSettings(tenant.id);
  await db
    .update(tenantSettingsTable)
    .set({
      ...(email_from_name !== undefined && { email_from_name }),
      ...(email_reply_to  !== undefined && { email_reply_to }),
      // Preserve independent internal alert settings when customer channels are saved.
      ...(notifPayload    !== undefined && { notifications: sql`${tenantSettingsTable.notifications} || ${JSON.stringify(notifPayload)}::jsonb` }),
      updated_at: new Date(),
    })
    .where(eq(tenantSettingsTable.tenant_id, tenant.id));

  return res.json({ ok: true });
});

/* ─── PATCH /settings/integrations/:type ───────────────────────────────── */

router.patch("/settings/integrations/:type", async (req: AuthRequest, res) => {
  if (!assertManager(req, res)) return;

  const slug = req.query.tenant as string;
  if (!slug) return res.status(400).json({ error: "tenant required" });

  const { type } = req.params;
  if (!["stripe", "whatsapp"].includes(type)) {
    return res.status(400).json({ error: "Invalid integration type" });
  }

  const tenant = await getTenant(slug);
  if (!tenant) return res.status(404).json({ error: "Tenant not found" });

  const { enabled, config } = req.body;

  const [existing] = await db
    .select()
    .from(integrationsTable)
    .where(and(eq(integrationsTable.tenant_id, tenant.id), eq(integrationsTable.type, type)))
    .limit(1);

  if (existing) {
    const existingConfig = (existing.config ?? {}) as Record<string, string>;
    const mergedConfig = { ...existingConfig, ...(config ?? {}) };
    await db
      .update(integrationsTable)
      .set({
        ...(enabled !== undefined && { enabled: Boolean(enabled) }),
        config: mergedConfig,
        updated_at: new Date(),
      })
      .where(and(eq(integrationsTable.tenant_id, tenant.id), eq(integrationsTable.type, type)));
  } else {
    await db.insert(integrationsTable).values({
      tenant_id: tenant.id,
      type,
      enabled: Boolean(enabled ?? false),
      config: config ?? {},
    });
  }

  return res.json({ ok: true });
});

/* ─── GET /settings/catalog ─────────────────────────────────────────────── */

router.get("/settings/catalog", async (req: AuthRequest, res) => {
  if (!assertManager(req, res)) return;

  const slug = req.query.tenant as string;
  if (!slug) return res.status(400).json({ error: "tenant required" });

  const tenant = await getTenant(slug);
  if (!tenant) return res.status(404).json({ error: "Tenant not found" });

  const items = await db
    .select()
    .from(catalogItemsTable)
    .where(eq(catalogItemsTable.tenant_id, tenant.id))
    .orderBy(catalogItemsTable.type, catalogItemsTable.name);

  return res.json({ items });
});

/* ─── POST /settings/catalog ─────────────────────────────────────────────── */

router.post("/settings/catalog", async (req: AuthRequest, res) => {
  if (!assertManager(req, res)) return;

  const slug = req.query.tenant as string;
  if (!slug) return res.status(400).json({ error: "tenant required" });

  const tenant = await getTenant(slug);
  if (!tenant) return res.status(404).json({ error: "Tenant not found" });

  const { type = "labour", sku, name, description, unit = "each", unit_price = "0.00", cost_price, taxable = true } = req.body;
  if (!name) return res.status(400).json({ error: "name required" });

  const [item] = await db.insert(catalogItemsTable).values({
    tenant_id: tenant.id,
    type, sku, name, description, unit,
    unit_price: String(unit_price),
    cost_price: cost_price ? String(cost_price) : null,
    taxable: Boolean(taxable),
  }).returning();

  return res.status(201).json({ item });
});

/* ─── POST /settings/catalog/bulk ────────────────────────────────────────── */

router.post("/settings/catalog/bulk", async (req: AuthRequest, res) => {
  if (!assertManager(req, res)) return;

  const slug = req.query.tenant as string;
  if (!slug) return res.status(400).json({ error: "tenant required" });

  const tenant = await getTenant(slug);
  if (!tenant) return res.status(404).json({ error: "Tenant not found" });

  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if (items.length === 0) return res.status(400).json({ error: "items required" });
  if (items.length > 500) return res.status(400).json({ error: "Maximum 500 items per upload" });

  const VALID_TYPES = ["labour", "part", "consumable", "sublet", "package"];
  const MAX_PRICE = 99_999_999;

  // USD → shop-currency conversion for rows marked as USD in the upload.
  // Gulf currencies are pegged to the USD; others use indicative rates.
  const USD_RATES: Record<string, number> = {
    USD: 1, AED: 3.6725, SAR: 3.75, QAR: 3.64, OMR: 0.3845, BHD: 0.376, KWD: 0.3066,
  };
  const shopCurrency = String(tenant.currency ?? "AED").toUpperCase();
  const usdRate = USD_RATES[shopCurrency];

  // Existing items for this tenant — duplicates are updated (prices only), not re-created.
  const existing = await db
    .select({ id: catalogItemsTable.id, sku: catalogItemsTable.sku, name: catalogItemsTable.name })
    .from(catalogItemsTable)
    .where(eq(catalogItemsTable.tenant_id, tenant.id));
  const bySku = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const r of existing) {
    if (r.sku?.trim()) bySku.set(r.sku.trim().toLowerCase(), r.id);
    if (r.name?.trim()) byName.set(r.name.trim().toLowerCase(), r.id);
  }
  const seenSkus = new Set<string>(); // in-file duplicate guards
  const seenNames = new Set<string>();

  const rows = [];
  const updates: Array<{ id: string; unit_price: string; cost_price: string | null }> = [];
  const errors: string[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i] ?? {};
    const name = String(it.name ?? "").trim().slice(0, 200);
    if (!name) { errors.push(`Row ${i + 1}: name is required`); continue; }
    let price = Number(it.unit_price ?? 0);
    let cost = it.cost_price !== undefined && it.cost_price !== null && it.cost_price !== "" ? Number(it.cost_price) : null;
    const rowCurrency = String(it.currency ?? "").trim().toUpperCase();
    const priceUsd = String(it.unit_price_currency ?? rowCurrency).trim().toUpperCase() === "USD";
    const costUsd = String(it.cost_price_currency ?? rowCurrency).trim().toUpperCase() === "USD";
    if ((priceUsd || costUsd) && shopCurrency !== "USD") {
      if (!usdRate) { errors.push(`Row ${i + 1} ("${name}"): can't convert USD to ${shopCurrency} — skipped`); continue; }
      // Round up so converted prices have no decimals.
      if (priceUsd && Number.isFinite(price)) price = Math.ceil(price * usdRate);
      if (costUsd && cost !== null && Number.isFinite(cost)) cost = Math.ceil(cost * usdRate);
    }
    if (!Number.isFinite(price) || price < 0 || price > MAX_PRICE) { errors.push(`Row ${i + 1} ("${name}"): invalid unit price`); continue; }
    if (cost !== null && (!Number.isFinite(cost) || cost < 0 || cost > MAX_PRICE)) { errors.push(`Row ${i + 1} ("${name}"): invalid cost price`); continue; }
    const skuVal = it.sku ? String(it.sku).trim().slice(0, 100) : null;
    if (skuVal) {
      const k = skuVal.toLowerCase();
      if (seenSkus.has(k)) { errors.push(`Row ${i + 1} ("${name}"): duplicate SKU "${skuVal}" in file — skipped`); continue; }
      seenSkus.add(k);
    }

    if (!skuVal) {
      const nk = name.toLowerCase();
      if (seenNames.has(nk)) { errors.push(`Row ${i + 1} ("${name}"): duplicate name in file — skipped`); continue; }
      seenNames.add(nk);
    }

    // Duplicate of an existing item (by SKU, or by name when no SKU) → update its prices.
    const existingId = (skuVal && bySku.get(skuVal.toLowerCase())) || (!skuVal && byName.get(name.toLowerCase())) || null;
    if (existingId) {
      updates.push({ id: existingId, unit_price: price.toFixed(2), cost_price: cost !== null ? cost.toFixed(2) : null });
      continue;
    }

    rows.push({
      tenant_id: tenant.id,
      type: VALID_TYPES.includes(it.type) ? it.type : "part",
      sku: skuVal,
      name,
      description: it.description ? String(it.description).trim().slice(0, 500) : null,
      unit: it.unit ? String(it.unit).trim().slice(0, 20) : "each",
      unit_price: price.toFixed(2),
      cost_price: cost !== null ? cost.toFixed(2) : null,
      taxable: it.taxable === undefined ? true : Boolean(it.taxable),
    });
  }

  if (rows.length === 0 && updates.length === 0) {
    return res.status(400).json({ error: "No valid rows found", details: errors });
  }

  const inserted = rows.length > 0
    ? await db.insert(catalogItemsTable).values(rows).returning({ id: catalogItemsTable.id })
    : [];
  for (const u of updates) {
    await db
      .update(catalogItemsTable)
      .set({ unit_price: u.unit_price, ...(u.cost_price !== null && { cost_price: u.cost_price }), updated_at: new Date() })
      .where(and(eq(catalogItemsTable.id, u.id), eq(catalogItemsTable.tenant_id, tenant.id)));
  }
  return res.status(201).json({ created: inserted.length, updated: updates.length, skipped: errors.length, errors });
});

/* ─── PATCH /settings/catalog/:id ────────────────────────────────────────── */

router.patch("/settings/catalog/:id", async (req: AuthRequest, res) => {
  if (!assertManager(req, res)) return;

  const slug = req.query.tenant as string;
  if (!slug) return res.status(400).json({ error: "tenant required" });

  const tenant = await getTenant(slug);
  if (!tenant) return res.status(404).json({ error: "Tenant not found" });

  const { type, sku, name, description, unit, unit_price, cost_price, taxable, is_active } = req.body;

  const [updated] = await db
    .update(catalogItemsTable)
    .set({
      ...(type        !== undefined && { type }),
      ...(sku         !== undefined && { sku }),
      ...(name        !== undefined && { name }),
      ...(description !== undefined && { description }),
      ...(unit        !== undefined && { unit }),
      ...(unit_price  !== undefined && { unit_price: String(unit_price) }),
      ...(cost_price  !== undefined && { cost_price: cost_price ? String(cost_price) : null }),
      ...(taxable     !== undefined && { taxable: Boolean(taxable) }),
      ...(is_active   !== undefined && { is_active: Boolean(is_active) }),
      updated_at: new Date(),
    })
    .where(and(eq(catalogItemsTable.id, req.params.id), eq(catalogItemsTable.tenant_id, tenant.id)))
    .returning();

  if (!updated) return res.status(404).json({ error: "Item not found" });
  return res.json({ item: updated });
});

/* ─── POST /settings/catalog/bulk-delete ────────────────────────────────── */

router.post("/settings/catalog/bulk-delete", async (req: AuthRequest, res) => {
  if (!assertManager(req, res)) return;

  const slug = req.query.tenant as string;
  if (!slug) return res.status(400).json({ error: "tenant required" });

  const tenant = await getTenant(slug);
  if (!tenant) return res.status(404).json({ error: "Tenant not found" });

  const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x: unknown) => typeof x === "string") : [];
  if (ids.length === 0) return res.status(400).json({ error: "ids required" });
  if (ids.length > 500) return res.status(400).json({ error: "Maximum 500 items per delete" });

  const deleted = await db
    .delete(catalogItemsTable)
    .where(and(inArray(catalogItemsTable.id, ids), eq(catalogItemsTable.tenant_id, tenant.id)))
    .returning({ id: catalogItemsTable.id });

  return res.json({ deleted: deleted.length });
});

/* ─── DELETE /settings/catalog/:id ──────────────────────────────────────── */

router.delete("/settings/catalog/:id", async (req: AuthRequest, res) => {
  if (!assertManager(req, res)) return;

  const slug = req.query.tenant as string;
  if (!slug) return res.status(400).json({ error: "tenant required" });

  const tenant = await getTenant(slug);
  if (!tenant) return res.status(404).json({ error: "Tenant not found" });

  await db
    .delete(catalogItemsTable)
    .where(and(eq(catalogItemsTable.id, req.params.id), eq(catalogItemsTable.tenant_id, tenant.id)));

  return res.json({ ok: true });
});

/* ─── helper: mask secrets ───────────────────────────────────────────────── */

function maskSecrets(cfg: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(cfg)) {
    if (["secret_key", "api_key", "token", "access_token", "private_key"].some((s) => k.includes(s))) {
      out[k] = v ? `${v.slice(0, 8)}••••••••` : "";
    } else {
      out[k] = v;
    }
  }
  return out;
}

export default router;
