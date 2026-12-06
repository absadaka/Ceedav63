import { Router } from "express";
import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db, planCatalogTable, tenantsTable } from "@workspace/db";
import { getUncachableStripeClient } from "../services/stripeClient.js";
import type { AuthRequest } from "../middleware/requireTenant.js";
import { getJobUsage } from "../lib/jobAllowance";
import { subscriptionTrialEnd } from "../lib/subscriptionTrial";
import { billingReturnOrigin } from "../lib/billingReturnUrl.js";
import { syncSubscriptionEntitlement } from "../services/subscriptionEntitlement";
import { trialExpired } from "../lib/trialAccess";

const router = Router();
const BILLING_ROLES = new Set(["owner"]);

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
router.get("/billing/access", async (req: AuthRequest, res) => {
  if (!req.user || !req.tenant?.id) return res.status(401).json({ error: "Sign in required." });
  const tenant = await getTenantForRequest(req);
  if (!tenant) return res.status(404).json({ error: "Workshop not found." });
  res.setHeader("Cache-Control", "no-store");
  return res.json({
    status: tenant.status,
    trial_ends_at: tenant.trial_ends_at,
    view_only: trialExpired(tenant),
  });
});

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
  if (upgrading && plan.monthly_job_limit !== null) return res.status(400).json({ error: "Choose a plan without a monthly job limit to unlock unlimited jobs." });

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
      if (subscription.items.data.length !== 1 || (subscription.items.data[0].quantity ?? 1) !== 1) {
        return res.status(409).json({ error: "This subscription needs a manual billing review before upgrading." });
      }
      if (subscription.items.data[0].price.id === priceId) {
        // Stripe rejects no-op confirmation sessions. Reconcile through the same
        // payment verification as webhooks; a selected price alone is not paid access.
        const entitlement = await syncSubscriptionEntitlement(stripe, subscription.id, tenant.id);
        if (!entitlement) {
          return res.status(409).json({ error: "This subscription needs a billing review before it can be refreshed." });
        }
        const active = entitlement.paid && entitlement.plan_key === plan.plan_key;
        return res.json({
          unchanged: true,
          plan_active: active,
          message: active
            ? "This plan is already active. Your billing status has been refreshed; no new payment is needed."
            : entitlement.subscription_status === "trialing"
              ? "This plan is already selected in Stripe, but the subscription is still in its trial. Paid-plan access starts after payment is confirmed. Use Manage billing to review your trial and payment details."
              : "This plan is already selected in Stripe, but payment has not been confirmed. Use Manage billing to review your invoice and payment details; a second subscription has not been created.",
        });
      }
      const price = await stripe.prices.retrieve(priceId);
      const productId = typeof price.product === "string" ? price.product : price.product.id;
      const configuration = await stripe.billingPortal.configurations.create({
        features: {
          // Stripe requires this alongside subscription updates, even for a
          // direct subscription_update_confirm flow.
          payment_method_update: { enabled: true },
          subscription_update: {
            enabled: true,
            default_allowed_updates: ["price"],
            proration_behavior: "always_invoice",
            products: [{ product: productId, prices: [priceId] }],
          },
        },
      }, { idempotencyKey: `ceeda-upgrade-confirm-with-payment-method-${priceId}` });
      const session = await stripe.billingPortal.sessions.create({
        customer: customerId,
        configuration: configuration.id,
        return_url: `${billingReturnOrigin(req)}/settings/billing?tenant=${encodeURIComponent(tenant.slug)}`,
        flow_data: {
          type: "subscription_update_confirm",
          subscription_update_confirm: {
            subscription: subscription.id,
            items: [{ id: subscription.items.data[0].id, price: priceId, quantity: 1 }],
          },
          after_completion: { type: "redirect", redirect: { return_url: `${billingReturnOrigin(req)}/settings/billing?tenant=${encodeURIComponent(tenant.slug)}&checkout=success` } },
        },
      });
      return res.json({ url: session.url });
    }

    // A database lock, rather than a process-local mutex, also covers autoscale
    // instances. Re-read billing state after waiting for a competing checkout.
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"billing-checkout:" + tenant.id}))`);
      const [current] = await tx.select().from(tenantsTable)
        .where(eq(tenantsTable.id, tenant.id)).limit(1);
      if (!current) return { status: 404, body: { error: "Tenant not found." } };
      if (subscriptionIsOpen(current.stripe_subscription_status)) {
        return { status: 409, body: { error: "This workspace already has a subscription. Use Manage billing to change it." } };
      }
      customerId = current.stripe_customer_id;
      if (!customerId) {
        const customer = await stripe.customers.create({
          name: current.name,
          email: req.user!.email,
          metadata: { tenant_id: tenant.id, tenant_slug: tenant.slug },
        }, { idempotencyKey: `ceeda-billing-customer-${tenant.id}` });
        customerId = customer.id;
        await tx.update(tenantsTable)
          .set({ stripe_customer_id: customerId, updated_at: new Date() })
          .where(eq(tenantsTable.id, tenant.id));
      }

      const sessions = [];
      for await (const session of stripe.checkout.sessions.list({
        customer: customerId, limit: 100, expand: ["data.line_items"],
      })) {
        if (session.mode === "subscription" && session.metadata?.tenant_id === tenant.id
          && session.client_reference_id === tenant.id) sessions.push(session);
      }
      // Read subscriptions AFTER sessions: a Checkout may complete while we
      // are listing it. Expiration below fails closed if an open link completes
      // after this check. Do not rely on the later webhook reaching our DB.
      for await (const subscription of stripe.subscriptions.list({ customer: customerId, status: "all", limit: 100 })) {
        if (subscriptionIsOpen(subscription.status)) {
          return { status: 409, body: { error: "This workspace already has a subscription. Use Manage billing to change it." } };
        }
      }
      if (sessions.some(session => session.status === "complete" && !session.subscription)) {
        return { status: 409, body: { error: "A previous checkout is still processing. Please try again shortly." } };
      }
      const openSessions = sessions.filter(session => session.status === "open");
      const returnUrl = `${billingReturnOrigin(req)}/settings/billing?tenant=${encodeURIComponent(tenant.slug)}`;
      const matching = openSessions.find(session =>
        session.metadata?.plan_key === plan.plan_key
        && session.metadata?.billing_interval === interval
        && session.line_items?.data.length === 1
        && session.line_items.data[0].price?.id === priceId
        && session.success_url === `${returnUrl}&checkout=success`
        && session.cancel_url === `${returnUrl}&checkout=cancelled`
        && session.url
        && session.expires_at > Math.floor(Date.now() / 1000));
      // Only one payable link may remain, even when switching price or interval.
      for (const session of openSessions) {
        if (session.id !== matching?.id) await stripe.checkout.sessions.expire(session.id);
      }
      if (matching) return { status: 200, body: { url: matching.url } };

      // The previous session is a durable attempt generation, not a time bucket.
      // This stays stable across retries/restarts, but rotates after expiration.
      // Stripe credentials isolate live/test; customer identity also scopes keys
      // when a tenant's billing account is replaced.
      const idempotencyKey = "ceeda-checkout-" + createHash("sha256").update(JSON.stringify([
        tenant.id, customerId, priceId, interval, returnUrl, sessions[0]?.id ?? "initial",
      ])).digest("hex");
      const trialEnd = subscriptionTrialEnd(current);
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
          ...(trialEnd ? { trial_end: trialEnd } : {}),
          metadata: {
            tenant_id: tenant.id,
            tenant_slug: tenant.slug,
            plan_key: plan.plan_key,
            billing_interval: interval,
          },
        },
        success_url: `${returnUrl}&checkout=success`,
        cancel_url: `${returnUrl}&checkout=cancelled`,
      }, { idempotencyKey });
      if (!session.url || session.status !== "open") {
        throw new Error("Stripe did not return an open checkout session.");
      }

      return { status: 200, body: { url: session.url } };
    });
    return res.status(result.status).json(result.body);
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
    const returnUrl = `${billingReturnOrigin(req)}/settings/billing?tenant=${encodeURIComponent(tenant.slug)}`;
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