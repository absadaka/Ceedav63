import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { db, planCatalogTable, tenantsTable } from "@workspace/db";
import { getUncachableStripeClient } from "../services/stripeClient.js";
import type { AuthRequest } from "../middleware/requireTenant.js";
import { getJobUsage } from "../lib/jobAllowance";
import { subscriptionTrialEnd } from "../lib/subscriptionTrial";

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
router.get("/billing/usage", async (req: AuthRequest, res) => {
  if (!assertOwner(req, res)) return;
  if (!req.tenant?.id) return res.status(401).json({ error: "Sign in required." });
  try {
    return res.json(await getJobUsage(req.tenant.id));
  } catch (error) {
    req.log.error({ err: error }, "Unable to read monthly job usage");
    return res.status(503).json({ error: "Usage unavailable. You can still manage your subscription and payment method.", code: "job_usage_unavailable" });
  }
});

router.post(["/billing/checkout", "/billing/upgrade"], async (req: AuthRequest, res) => {
  if (!assertOwner(req, res)) return;

  const planKey = typeof req.body?.plan_key === "string" ? req.body.plan_key.trim() : "";
  const interval = req.body?.interval === "annual" ? "annual" : "monthly";
  if (!planKey) return res.status(400).json({ error: "plan_key is required." });
  if (planKey === "enterprise") {
    return res.status(400).json({ error: "Enterprise subscriptions require contacting sales." });
  }

  const tenant = await getTenantForRequest(req);
  if (!tenant) return res.status(404).json({ error: "Tenant not found." });

  const upgrading = req.path === "/billing/upgrade";
  if (upgrading && planKey !== "professional") return res.status(400).json({ error: "Choose Professional to unlock unlimited jobs." });
  if (subscriptionIsOpen(tenant.stripe_subscription_status) && !upgrading) {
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
    if (upgrading && tenant.stripe_subscription_id && subscriptionIsOpen(tenant.stripe_subscription_status)) {
      if (!customerId) return res.status(409).json({ error: "Billing customer is missing. Please contact support." });
      const subscription = await stripe.subscriptions.retrieve(tenant.stripe_subscription_id);
      if (subscription.items.data.length !== 1) return res.status(409).json({ error: "This subscription needs a manual billing review before upgrading." });
      const price = await stripe.prices.retrieve(priceId);
      const productId = typeof price.product === "string" ? price.product : price.product.id;
      const configuration = await stripe.billingPortal.configurations.create({
        features: {
          subscription_update: {
            enabled: true,
            default_allowed_updates: ["price"],
            proration_behavior: "always_invoice",
            products: [{ product: productId, prices: [priceId] }],
          },
        },
      }, { idempotencyKey: `ceeda-upgrade-confirm-${priceId}` });
      const session = await stripe.billingPortal.sessions.create({
        customer: customerId,
        configuration: configuration.id,
        return_url: `${siteUrl()}/settings/billing?tenant=${encodeURIComponent(tenant.slug)}`,
        flow_data: {
          type: "subscription_update_confirm",
          subscription_update_confirm: {
            subscription: subscription.id,
            items: [{ id: subscription.items.data[0].id, price: priceId, quantity: 1 }],
          },
          after_completion: { type: "redirect", redirect: { return_url: `${siteUrl()}/settings/billing?tenant=${encodeURIComponent(tenant.slug)}&checkout=success` } },
        },
      });
      return res.json({ url: session.url });
    }

    if (!customerId) {
      const customer = await stripe.customers.create({
        name: tenant.name,
        email: req.user!.email,
        metadata: { tenant_id: tenant.id, tenant_slug: tenant.slug },
      }, { idempotencyKey: `ceeda-billing-customer-${tenant.id}` });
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
        ...(subscriptionTrialEnd(tenant) ? { trial_end: subscriptionTrialEnd(tenant) } : {}),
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
  try {
    const stripe = await getUncachableStripeClient();
    let customerId = tenant.stripe_customer_id;
    if (!customerId) {
      const customer = await stripe.customers.create({
        name: tenant.name, email: req.user!.email,
        metadata: { tenant_id: tenant.id, tenant_slug: tenant.slug },
      }, { idempotencyKey: `ceeda-billing-customer-${tenant.id}` });
      customerId = customer.id;
      await db.update(tenantsTable).set({ stripe_customer_id: customerId, updated_at: new Date() })
        .where(eq(tenantsTable.id, tenant.id));
    }
    const returnUrl = `${siteUrl()}/settings/billing?tenant=${encodeURIComponent(tenant.slug)}`;
    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: returnUrl,
      ...(req.body?.action === "payment_method_update" ? {
        flow_data: { type: "payment_method_update" as const },
      } : {}),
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