import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { db, planCatalogTable, tenantsTable } from "@workspace/db";
import { getUncachableStripeClient } from "../services/stripeClient.js";
import type { AuthRequest } from "../middleware/requireTenant.js";

const router = Router();
const BILLING_ROLES = new Set(["owner"]);

function siteUrl(): string {
  return process.env.APP_URL
    ?? (process.env.REPLIT_DEV_DOMAIN
      ? `https://${process.env.REPLIT_DEV_DOMAIN}`
      : "https://www.ceeda.me");
}

function assertOwner(req: AuthRequest, res: any): boolean {
  if (!req.user || !BILLING_ROLES.has(req.user.role)) {
    res.status(403).json({ error: "Only the workspace owner can manage billing." });
    return false;
  }
  return true;
}

async function getTenantForRequest(req: AuthRequest) {
  if (!req.tenant?.id) return null;
  const [tenant] = await db
    .select()
    .from(tenantsTable)
    .where(eq(tenantsTable.id, req.tenant.id))
    .limit(1);
  return tenant ?? null;
}

function subscriptionIsOpen(status?: string | null): boolean {
  return !!status && !["canceled", "incomplete_expired", "unpaid"].includes(status);
}

function invoiceSubscriptionId(invoice: any): string | null {
  if (typeof invoice.subscription === "string") return invoice.subscription;
  return invoice.parent?.subscription_details?.subscription
    ?? invoice.parent?.subscription_details?.subscription_item
    ?? null;
}

/* POST /billing/checkout — start a recurring SaaS subscription */
router.post("/billing/checkout", async (req: AuthRequest, res) => {
  if (!assertOwner(req, res)) return;

  const planKey = typeof req.body?.plan_key === "string" ? req.body.plan_key.trim() : "";
  const interval = req.body?.interval === "annual" ? "annual" : "monthly";
  if (!planKey) return res.status(400).json({ error: "plan_key is required." });
  if (planKey === "enterprise") {
    return res.status(400).json({ error: "Enterprise subscriptions require contacting sales." });
  }

  const tenant = await getTenantForRequest(req);
  if (!tenant) return res.status(404).json({ error: "Tenant not found." });

  if (subscriptionIsOpen(tenant.stripe_subscription_status)) {
    return res.status(409).json({
      error: "This workspace already has a subscription. Use Manage billing to change it.",
    });
  }

  const [plan] = await db
    .select()
    .from(planCatalogTable)
    .where(and(
      eq(planCatalogTable.plan_key, planKey),
      eq(planCatalogTable.is_active, true),
    ))
    .limit(1);
  if (!plan) return res.status(404).json({ error: "Plan not found or unavailable." });

  const priceId = interval === "annual"
    ? plan.stripe_annual_price_id
    : plan.stripe_monthly_price_id;
  if (!priceId) {
    return res.status(409).json({
      error: `The ${interval} price for this plan has not been configured yet.`,
    });
  }

  try {
    const stripe = await getUncachableStripeClient();
    let customerId = tenant.stripe_customer_id;

    if (!customerId) {
      const customer = await stripe.customers.create({
        name: tenant.name,
        email: req.user!.email,
        metadata: { tenant_id: tenant.id, tenant_slug: tenant.slug },
      });
      customerId = customer.id;
      await db.update(tenantsTable)
        .set({ stripe_customer_id: customerId, updated_at: new Date() })
        .where(eq(tenantsTable.id, tenant.id));
    }

    const returnUrl = `${siteUrl()}/settings/billing?tenant=${encodeURIComponent(tenant.slug)}`;
    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: "subscription",
      line_items: [{ price: priceId, quantity: 1 }],
      allow_promotion_codes: true,
      client_reference_id: tenant.id,
      metadata: {
        tenant_id: tenant.id,
        tenant_slug: tenant.slug,
        plan_key: plan.plan_key,
        billing_interval: interval,
      },
      subscription_data: {
        metadata: {
          tenant_id: tenant.id,
          tenant_slug: tenant.slug,
          plan_key: plan.plan_key,
          billing_interval: interval,
        },
      },
      success_url: `${returnUrl}&checkout=success`,
      cancel_url: `${returnUrl}&checkout=cancelled`,
    });

    return res.json({ url: session.url });
  } catch (err: any) {
    console.error("[billing] Failed to create subscription checkout:", err.message);
    return res.status(502).json({ error: "Unable to start Stripe checkout right now." });
  }
});

/* POST /billing/portal — payment method, invoices, cancellation, and changes */
router.post("/billing/portal", async (req: AuthRequest, res) => {
  if (!assertOwner(req, res)) return;

  const tenant = await getTenantForRequest(req);
  if (!tenant) return res.status(404).json({ error: "Tenant not found." });
  if (!tenant.stripe_customer_id) {
    return res.status(409).json({ error: "No Stripe customer exists for this workspace yet." });
  }

  try {
    const stripe = await getUncachableStripeClient();
    const returnUrl = `${siteUrl()}/settings/billing?tenant=${encodeURIComponent(tenant.slug)}`;
    const session = await stripe.billingPortal.sessions.create({
      customer: tenant.stripe_customer_id,
      return_url: returnUrl,
    });
    return res.json({ url: session.url });
  } catch (err: any) {
    console.error("[billing] Failed to create customer portal session:", err.message);
    return res.status(502).json({ error: "Unable to open Stripe billing right now." });
  }
});

/* GET /billing/invoices — invoices synced from Stripe for this tenant */
router.get("/billing/invoices", async (req: AuthRequest, res) => {
  if (!assertOwner(req, res)) return;

  const tenant = await getTenantForRequest(req);
  if (!tenant) return res.status(404).json({ error: "Tenant not found." });
  if (!tenant.stripe_customer_id) return res.json({ invoices: [] });

  try {
    const stripe = await getUncachableStripeClient();
    const result = await stripe.invoices.list({
      customer: tenant.stripe_customer_id,
      limit: 24,
    });
    return res.json({
      invoices: result.data.map((invoice) => ({
        id: invoice.id,
        number: invoice.number,
        status: invoice.status,
        amount_due: invoice.amount_due,
        amount_paid: invoice.amount_paid,
        currency: invoice.currency,
        hosted_invoice_url: invoice.hosted_invoice_url,
        invoice_pdf: invoice.invoice_pdf,
        created_at: invoice.created,
        period_start: invoice.period_start,
        period_end: invoice.period_end,
      })),
    });
  } catch (err: any) {
    console.error("[billing] Failed to list invoices:", err.message);
    return res.status(502).json({ error: "Unable to load billing history right now." });
  }
});

export default router;