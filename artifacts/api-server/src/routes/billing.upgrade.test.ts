import express from "express";
import request from "supertest";
import Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  tenant: {} as any, plan: {} as any, subscription: {} as any, invoice: {} as any,
  lines: [] as any[], role: "owner", stripe: {} as any, values: [] as any[],
  invalidate: vi.fn(), alerts: vi.fn(), drain: vi.fn(),
}));
vi.mock("@workspace/db", () => {
  const tenantsTable = { id: "tenant_id", stripe_subscription_id: "subscription_id" };
  const planCatalogTable = { plan_key: "plan_key", is_active: "is_active", stripe_monthly_price_id: "monthly", stripe_annual_price_id: "annual" };
  return {
    tenantsTable, planCatalogTable, invoicesTable: {}, paymentsTable: {}, jobsTable: {},
    quotationsTable: {}, quoteAdvancePaymentsTable: {},
    db: {
      select: () => {
        let table: any;
        const chain: any = {
          from: (t: any) => { table = t; return chain; }, where: () => chain,
          limit: async () => table === tenantsTable ? [state.tenant] : state.plan ? [state.plan] : [],
        };
        return chain;
      },
      update: () => ({
        set: (values: any) => ({
          where: async () => { state.values.push(values); Object.assign(state.tenant, values); },
        }),
      }),
    },
  };
});
vi.mock("../services/stripeClient.js", () => ({
  getUncachableStripeClient: async () => state.stripe,
  getStripeWebhookSecret: async () => "whsec_isolated_unit_test",
}));
vi.mock("../lib/authCache", () => ({ invalidateTenantSlug: state.invalidate }));
vi.mock("../lib/jobAllowance", () => ({ getJobUsage: vi.fn() }));
vi.mock("../services/slackStripeAlerts.js", () => ({ queueStripeAlerts: state.alerts }));
vi.mock("../services/slackAlerts.js", () => ({ drainSlackAlerts: state.drain }));

import billingRouter from "./billing";
import { handleStripeWebhook } from "./stripeWebhook";
import { hasPaidPrice } from "../services/subscriptionEntitlement";

const signing = new Stripe("sk_test_not_a_real_key");
const app = express();
app.post("/api/stripe/webhook", express.raw({ type: "application/json" }), handleStripeWebhook);
app.use(express.json());
app.use((req: any, _res, next) => {
  req.user = { role: state.role, email: "owner@example.invalid" };
  req.tenant = { id: "tenant_fixture" };
  next();
});
app.use("/api", billingRouter);

function webhook(type: string, object: any) {
  const payload = JSON.stringify({ id: "evt_fixture", object: "event", type, data: { object } });
  const signature = signing.webhooks.generateTestHeaderString({ payload, secret: "whsec_isolated_unit_test" });
  return request(app).post("/api/stripe/webhook").set("Content-Type", "application/json")
    .set("stripe-signature", signature).send(payload);
}

beforeEach(() => {
  vi.clearAllMocks();
  state.role = "owner"; state.values = [];
  state.tenant = {
    id: "tenant_fixture", slug: "billing-fixture", name: "Fixture workshop", plan: "starter",
    status: "trial", trial_ends_at: new Date("2026-03-29"), stripe_customer_id: "cus_fixture",
    stripe_subscription_id: null, stripe_subscription_status: null,
  };
  state.plan = { plan_key: "professional", stripe_monthly_price_id: "price_monthly", stripe_annual_price_id: "price_annual" };
  state.invoice = { id: "in_fixture", status: "paid" };
  state.lines = [{ pricing: { price_details: { price: "price_monthly" } }, amount: 9900 }];
  state.subscription = {
    id: "sub_fixture", customer: "cus_fixture", status: "active",
    metadata: { tenant_id: "tenant_fixture" }, pending_update: null,
    items: { data: [{ id: "si_fixture", price: { id: "price_monthly" }, current_period_end: 1900000000 }] },
    latest_invoice: state.invoice,
  };
  state.stripe = {
    checkout: { sessions: { create: vi.fn().mockResolvedValue({ url: "https://checkout.stripe.com/c/pay/fixture" }) } },
    subscriptions: { retrieve: vi.fn(async () => state.subscription) },
    invoices: { retrieve: vi.fn(async () => state.invoice), listLineItems: vi.fn(async () => ({ data: state.lines })) },
    webhooks: signing.webhooks,
  };
});

describe("owner checkout and signed payment webhook", () => {
  it("sends the configured monthly price to Checkout and only switches plans after a signed paid event", async () => {
    const checkout = await request(app).post("/api/billing/upgrade").send({ plan_key: "professional", interval: "monthly" });
    expect(checkout.status).toBe(200);
    expect(checkout.body.url).toMatch(/^https:\/\/checkout.stripe.com/);
    expect(state.stripe.checkout.sessions.create).toHaveBeenCalledWith(expect.objectContaining({
      mode: "subscription", customer: "cus_fixture", line_items: [{ price: "price_monthly", quantity: 1 }],
      success_url: expect.stringContaining("/settings/billing?tenant=billing-fixture&checkout=success"),
      subscription_data: { metadata: expect.objectContaining({ tenant_id: "tenant_fixture", plan_key: "professional" }) },
    }));
    expect(state.tenant.plan).toBe("starter");
    const paid = await webhook("checkout.session.completed", {
      mode: "subscription", subscription: "sub_fixture", metadata: { tenant_id: "tenant_fixture" },
    });
    expect(paid.status).toBe(200);
    expect(state.tenant).toMatchObject({
      plan: "professional", status: "active", trial_ends_at: null,
      stripe_subscription_status: "active", stripe_subscription_id: "sub_fixture",
      stripe_current_period_end: new Date(1900000000 * 1000),
    });
    expect(state.invalidate).toHaveBeenCalledWith("billing-fixture");
  });
  it("uses the annual Stripe price for annual checkout", async () => {
    expect((await request(app).post("/api/billing/upgrade").send({ plan_key: "professional", interval: "annual" })).status).toBe(200);
    expect(state.stripe.checkout.sessions.create).toHaveBeenCalledWith(expect.objectContaining({
      line_items: [{ price: "price_annual", quantity: 1 }],
    }));
  });
  it.each(["admin", "technician", "service_advisor"])("rejects %s before creating Checkout", async role => {
    state.role = role;
    expect((await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" })).status).toBe(403);
    expect(state.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
  it("rejects an unavailable plan or missing price without creating Checkout", async () => {
    state.plan = null;
    expect((await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" })).status).toBe(404);
    state.plan = { plan_key: "professional" };
    expect((await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" })).status).toBe(409);
    expect(state.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
  it("does not create a second subscription for an existing subscriber", async () => {
    state.tenant.stripe_subscription_status = "active";
    state.tenant.stripe_subscription_id = "sub_existing";
    expect((await request(app).post("/api/billing/checkout").send({ plan_key: "professional" })).status).toBe(409);
    expect(state.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
  it("rejects unsigned and forged events without changing billing", async () => {
    expect((await request(app).post("/api/stripe/webhook").send({ type: "invoice.paid" })).status).toBe(400);
    expect((await request(app).post("/api/stripe/webhook").set("stripe-signature", "forged").send({})).status).toBe(400);
    expect(state.values).toEqual([]);
  });
  it("handles invoice.paid arriving first and replays without losing the paid plan", async () => {
    for (let i = 0; i < 2; i++) {
      expect((await webhook("invoice.paid", { parent: { subscription_details: { subscription: "sub_fixture" } } })).status).toBe(200);
      expect(state.tenant.plan).toBe("professional");
    }
  });
  it("does not upgrade on unpaid checkout, but upgrades when the later invoice is paid", async () => {
    state.invoice.status = "open";
    expect((await webhook("checkout.session.completed", {
      mode: "subscription", subscription: "sub_fixture", metadata: { tenant_id: "tenant_fixture" },
    })).status).toBe(200);
    expect(state.tenant.plan).toBe("starter");
    state.invoice.status = "paid";
    expect((await webhook("invoice.paid", { subscription: "sub_fixture" })).status).toBe(200);
    expect(state.tenant.plan).toBe("professional");
  });
  it("ignores a signed subscription belonging to another Stripe customer", async () => {
    state.subscription.customer = "cus_someone_else";
    expect((await webhook("customer.subscription.updated", { id: "sub_fixture" })).status).toBe(200);
    expect(state.values).toEqual([]);
  });
  it("does not grant Professional based on an old paid price or a pending change", () => {
    expect(hasPaidPrice(state.subscription, state.invoice, [{ price: "price_old", amount: 9900 }])).toBe(false);
    state.subscription.pending_update = {};
    expect(hasPaidPrice(state.subscription, state.invoice, state.lines)).toBe(false);
  });
});
