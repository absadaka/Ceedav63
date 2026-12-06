import express from "express";
import request from "supertest";
import Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  tenant: {} as any, plan: {} as any, subscription: {} as any, invoice: {} as any,
  lines: [] as any[], role: "owner", stripe: {} as any, values: [] as any[],
  invalidate: vi.fn(), alerts: vi.fn(), drain: vi.fn(),
  sessions: [] as any[], tail: Promise.resolve(), lock: vi.fn(),
}));
vi.mock("@workspace/db", () => {
  const tenantsTable = { id: "tenant_id", stripe_subscription_id: "subscription_id" };
  const planCatalogTable = { plan_key: "plan_key", is_active: "is_active", stripe_monthly_price_id: "monthly", stripe_annual_price_id: "annual" };
  const db = {
      transaction: async (fn: any) => {
        const previous = state.tail;
        let release!: () => void;
        state.tail = new Promise<void>(resolve => { release = resolve; });
        await previous;
        try { return await fn(db); } finally { release(); }
      },
      execute: state.lock,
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
  };
  return {
    tenantsTable, planCatalogTable, invoicesTable: {}, paymentsTable: {}, jobsTable: {},
    quotationsTable: {}, quoteAdvancePaymentsTable: {}, db,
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
afterEach(() => vi.unstubAllEnvs());
const app = express();
app.post("/api/stripe/webhook", express.raw({ type: "application/json" }), handleStripeWebhook);
app.use(express.json());
app.use((req: any, _res, next) => {
  req.user = { role: state.role, email: "owner@example.invalid" };
  req.tenant = { id: state.tenant.id };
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
  state.role = "owner"; state.values = []; state.sessions = []; state.tail = Promise.resolve();
  state.tenant = {
    id: "tenant_fixture", slug: "billing-fixture", name: "Fixture workshop", plan: "starter",
    status: "trial", trial_ends_at: new Date("2026-03-29"), stripe_customer_id: "cus_fixture",
    stripe_subscription_id: null, stripe_subscription_status: null,
  };
  state.plan = { plan_key: "professional", monthly_job_limit: null, stripe_monthly_price_id: "price_monthly", stripe_annual_price_id: "price_annual" };
  state.invoice = { id: "in_fixture", status: "paid" };
  state.lines = [{ pricing: { price_details: { price: "price_monthly" } }, amount: 9900 }];
  state.subscription = {
    id: "sub_fixture", customer: "cus_fixture", status: "active",
    metadata: { tenant_id: "tenant_fixture" }, pending_update: null,
    items: { data: [{ id: "si_fixture", price: { id: "price_monthly" }, current_period_end: 1900000000 }] },
    latest_invoice: state.invoice,
  };
  state.stripe = {
    customers: { create: vi.fn(async () => ({ id: "cus_created" })) },
    checkout: { sessions: {
      list: vi.fn(() => (async function* () { yield* state.sessions; })()),
      expire: vi.fn(async (id: string) => {
        const session = state.sessions.find(s => s.id === id);
        session.status = "expired"; return session;
      }),
      create: vi.fn(async (params: any) => {
        const session = {
          ...params, id: `cs_fixture_${state.sessions.length}`, status: "open",
          url: `https://checkout.stripe.com/c/pay/fixture_${state.sessions.length}`,
          expires_at: Math.floor(Date.now() / 1000) + 86400,
          line_items: { data: [{ price: { id: params.line_items[0].price } }] },
        };
        state.sessions.unshift(session);
        return session;
      }),
    } },
    subscriptions: {
      retrieve: vi.fn(async () => state.subscription),
      list: vi.fn(() => (async function* () {})()),
    },
    prices: { retrieve: vi.fn(async () => ({ product: "prod_fixture" })) },
    billingPortal: {
      configurations: { create: vi.fn(async (params: any) => {
        if (params.features?.subscription_update?.enabled && !params.features?.payment_method_update?.enabled) {
          throw new Error("Cannot enable subscription updates while payment method update is disabled.");
        }
        return { id: "bpc_fixture" };
      }) },
      sessions: { create: vi.fn(async () => ({ url: "https://billing.stripe.com/fixture" })) },
    },
    invoices: { retrieve: vi.fn(async () => state.invoice), listLineItems: vi.fn(async () => ({ data: state.lines })) },
    webhooks: signing.webhooks,
  };
});

describe("owner checkout and signed payment webhook", () => {
  it("returns checkout and portal to the signed-in domain rather than the old APP_URL", async () => {
    vi.stubEnv("REPLIT_DEPLOYMENT", "1");
    vi.stubEnv("APP_URL", "https://www.ceeda.me");
    await request(app).post("/api/billing/checkout").set("Origin", "https://www.getceeda.com")
      .send({ plan_key: "professional" }).expect(200);
    expect(state.stripe.checkout.sessions.create.mock.calls[0][0].success_url)
      .toBe("https://www.getceeda.com/settings/billing?tenant=billing-fixture&checkout=success");
    await request(app).post("/api/billing/portal").set("Origin", "https://getceeda.com").send({}).expect(200);
    expect(state.stripe.billingPortal.sessions.create.mock.calls[0][0].return_url)
      .toBe("https://getceeda.com/settings/billing?tenant=billing-fixture");
  });
  it("replaces old-domain checkout links only after safely expiring them", async () => {
    vi.stubEnv("REPLIT_DEPLOYMENT", "1");
    await request(app).post("/api/billing/checkout").set("Origin", "https://getceeda.com")
      .send({ plan_key: "professional" }).expect(200);
    const old = state.sessions[0];
    old.success_url = "https://www.ceeda.me/settings/billing?tenant=billing-fixture&checkout=success";
    await request(app).post("/api/billing/checkout").set("Origin", "https://getceeda.com")
      .send({ plan_key: "professional" }).expect(200);
    expect(state.stripe.checkout.sessions.expire).toHaveBeenCalledWith(old.id);
    expect(old.status).toBe("expired");
    expect(state.sessions.filter(s => s.status === "open")).toHaveLength(1);
    expect(state.sessions[0].success_url).toContain("https://getceeda.com/");
  });
  it("sends the configured monthly price to Checkout and only switches plans after a signed paid event", async () => {
    const checkout = await request(app).post("/api/billing/upgrade").send({ plan_key: "professional", interval: "monthly" });
    expect(checkout.status).toBe(200);
    expect(checkout.body.url).toMatch(/^https:\/\/checkout.stripe.com/);
    expect(state.stripe.checkout.sessions.create).toHaveBeenCalledWith(expect.objectContaining({
      mode: "subscription", customer: "cus_fixture", line_items: [{ price: "price_monthly", quantity: 1 }],
      success_url: expect.stringContaining("/settings/billing?tenant=billing-fixture&checkout=success"),
      subscription_data: { metadata: expect.objectContaining({ tenant_id: "tenant_fixture", plan_key: "professional" }) },
    }), { idempotencyKey: expect.stringMatching(/^ceeda-checkout-/) });
    expect(state.tenant.plan).toBe("starter");
    expect((await request(app).get("/api/billing/access").expect(200)).body.view_only).toBe(true);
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
    expect((await request(app).get("/api/billing/access").expect(200)).body.view_only).toBe(false);
  });
  it("uses the annual Stripe price for annual checkout", async () => {
    expect((await request(app).post("/api/billing/upgrade").send({ plan_key: "professional", interval: "annual" })).status).toBe(200);
    expect(state.stripe.checkout.sessions.create).toHaveBeenCalledWith(expect.objectContaining({
      line_items: [{ price: "price_annual", quantity: 1 }],
    }), { idempotencyKey: expect.stringMatching(/^ceeda-checkout-/) });
  });
  it("reuses one unpaid session across retries and both checkout routes", async () => {
    const first = await request(app).post("/api/billing/checkout").send({ plan_key: "professional" }).expect(200);
    const retry = await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" }).expect(200);
    expect(retry.body).toEqual(first.body);
    expect(state.stripe.checkout.sessions.create).toHaveBeenCalledOnce();
    expect(state.tenant.stripe_subscription_id).toBeNull();
    expect(state.lock).toHaveBeenCalledTimes(2);
    expect(state.stripe.checkout.sessions.list).toHaveBeenCalledWith({
      customer: "cus_fixture", limit: 100, expand: ["data.line_items"],
    });
  });
  it("serializes concurrent checkout requests, including first-time customer creation", async () => {
    state.tenant.stripe_customer_id = null;
    const responses = await Promise.all(Array.from({ length: 8 }, (_, i) =>
      request(app).post(i % 2 ? "/api/billing/checkout" : "/api/billing/upgrade")
        .send({ plan_key: "professional" })));
    expect(responses.map(r => r.status)).toEqual(Array(8).fill(200));
    expect(new Set(responses.map(r => r.body.url)).size).toBe(1);
    expect(state.stripe.checkout.sessions.create).toHaveBeenCalledOnce();
    expect(state.stripe.customers.create).toHaveBeenCalledOnce();
    // The lock is an actual PostgreSQL advisory lock, not just in-memory state.
    const { PgDialect } = await import("drizzle-orm/pg-core");
    const lockQuery = new PgDialect().sqlToQuery(state.lock.mock.calls[0][0]);
    expect(lockQuery.sql).toContain("pg_advisory_xact_lock");
    expect(lockQuery.params).toEqual(["billing-checkout:tenant_fixture"]);
  });
  it("expires a previous interval before creating a different payable session", async () => {
    await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" }).expect(200);
    const first = state.sessions[0];
    const annual = await request(app).post("/api/billing/upgrade")
      .send({ plan_key: "professional", interval: "annual" }).expect(200);
    expect(first.status).toBe("expired");
    expect(state.stripe.checkout.sessions.expire).toHaveBeenCalledWith(first.id);
    expect(annual.body.url).not.toBe(first.url);
    expect(state.sessions.filter(s => s.status === "open")).toHaveLength(1);
    expect(state.stripe.checkout.sessions.expire.mock.invocationCallOrder[0])
      .toBeLessThan(state.stripe.checkout.sessions.create.mock.invocationCallOrder[1]);
  });
  it("allows a fresh attempt after expiration with a new idempotency key", async () => {
    await request(app).post("/api/billing/checkout").send({ plan_key: "professional" }).expect(200);
    state.sessions[0].status = "expired";
    await request(app).post("/api/billing/checkout").send({ plan_key: "professional" }).expect(200);
    const calls = state.stripe.checkout.sessions.create.mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][1].idempotencyKey).not.toBe(calls[1][1].idempotencyKey);
  });
  it("keeps only one payable session when different intervals arrive concurrently", async () => {
    const responses = await Promise.all(["monthly", "annual"].map(interval =>
      request(app).post("/api/billing/upgrade").send({ plan_key: "professional", interval })));
    expect(responses.map(r => r.status)).toEqual([200, 200]);
    expect(state.sessions.filter(s => s.status === "open")).toHaveLength(1);
    expect(state.stripe.checkout.sessions.expire).toHaveBeenCalledOnce();
  });
  it("replaces an open session if the configured Stripe price changed", async () => {
    await request(app).post("/api/billing/checkout").send({ plan_key: "professional" }).expect(200);
    const first = state.sessions[0];
    state.plan.stripe_monthly_price_id = "price_revised_fixture";
    await request(app).post("/api/billing/checkout").send({ plan_key: "professional" }).expect(200);
    expect(first.status).toBe("expired");
    expect(state.sessions[0].line_items.data[0].price.id).toBe("price_revised_fixture");
  });
  it("closes duplicate legacy links before returning the matching open session", async () => {
    await request(app).post("/api/billing/checkout").send({ plan_key: "professional" }).expect(200);
    const original = state.sessions[0];
    state.sessions.push({ ...original, id: "cs_legacy_duplicate" });
    const retry = await request(app).post("/api/billing/checkout").send({ plan_key: "professional" }).expect(200);
    expect(retry.body.url).toBe(original.url);
    expect(state.stripe.checkout.sessions.create).toHaveBeenCalledOnce();
    expect(state.stripe.checkout.sessions.expire).toHaveBeenCalledWith("cs_legacy_duplicate");
  });
  it("recovers a session when Stripe created it but the response was lost", async () => {
    const create = state.stripe.checkout.sessions.create.getMockImplementation()!;
    state.stripe.checkout.sessions.create.mockImplementationOnce(async (...args: any[]) => {
      await create(...args);
      throw new Error("Isolated fixture: response lost");
    });
    await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" }).expect(502);
    const retry = await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" }).expect(200);
    expect(retry.body.url).toBe(state.sessions[0].url);
    expect(state.stripe.checkout.sessions.create).toHaveBeenCalledOnce();
  });
  it("keeps idempotency stable when a failed attempt created no session", async () => {
    state.stripe.checkout.sessions.create.mockRejectedValueOnce(new Error("Isolated fixture: unavailable"));
    await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" }).expect(502);
    await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" }).expect(200);
    const calls = state.stripe.checkout.sessions.create.mock.calls;
    expect(calls[0][1]).toEqual(calls[1][1]);
  });
  it("does not reuse another tenant's session or idempotency key", async () => {
    await request(app).post("/api/billing/checkout").send({ plan_key: "professional" }).expect(200);
    const first = state.sessions[0];
    const key = state.stripe.checkout.sessions.create.mock.calls[0][1].idempotencyKey;
    state.tenant = { ...state.tenant, id: "tenant_other", slug: "other-fixture", stripe_customer_id: "cus_other" };
    const other = await request(app).post("/api/billing/checkout").send({ plan_key: "professional" }).expect(200);
    expect(other.body.url).not.toBe(first.url);
    expect(state.stripe.checkout.sessions.create.mock.calls[1][1].idempotencyKey).not.toBe(key);
    expect(state.stripe.checkout.sessions.expire).not.toHaveBeenCalled();
    expect(state.stripe.checkout.sessions.list).toHaveBeenLastCalledWith(expect.objectContaining({ customer: "cus_other" }));
  });
  it("does not share pending checkout state between isolated Stripe accounts", async () => {
    await request(app).post("/api/billing/checkout").send({ plan_key: "professional" }).expect(200);
    const firstAccountSession = state.sessions[0];
    // A second client/account has a separate session store, as live/test do.
    state.sessions = [];
    const create = state.stripe.checkout.sessions.create.getMockImplementation()!;
    state.stripe.checkout.sessions.create.mockImplementationOnce(async (...args: any[]) => {
      const session = await create(...args);
      session.url = "https://checkout.stripe.com/c/pay/other_account";
      return session;
    });
    const other = await request(app).post("/api/billing/checkout").send({ plan_key: "professional" }).expect(200);
    expect(other.body.url).not.toBe(firstAccountSession.url);
    expect(state.stripe.checkout.sessions.create).toHaveBeenCalledTimes(2);
  });
  it("blocks another checkout while a completed subscription awaits its webhook", async () => {
    state.stripe.subscriptions.list.mockImplementation(() => (async function* () {
      yield { ...state.subscription, status: "incomplete" };
    })());
    await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" }).expect(409);
    expect(state.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
  it("checks subscriptions after listing sessions to catch checkout completion during the request", async () => {
    state.stripe.checkout.sessions.list.mockImplementationOnce(() => (async function* () {
      state.stripe.subscriptions.list.mockImplementationOnce(() => (async function* () {
        yield { ...state.subscription, status: "trialing" };
      })());
      yield {
        id: "cs_completed_fixture", mode: "subscription", status: "complete",
        metadata: { tenant_id: state.tenant.id }, client_reference_id: state.tenant.id,
        subscription: "sub_fixture",
      };
    })());
    await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" }).expect(409);
    expect(state.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
  it("does not replace a completed checkout still waiting for its subscription", async () => {
    state.sessions.push({
      id: "cs_processing_fixture", mode: "subscription", status: "complete",
      metadata: { tenant_id: state.tenant.id }, client_reference_id: state.tenant.id,
      subscription: null,
    });
    await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" }).expect(409);
    expect(state.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
  it("rechecks subscription state after acquiring the lock", async () => {
    state.lock.mockImplementationOnce(async () => { state.tenant.stripe_subscription_status = "active"; });
    await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" }).expect(409);
    expect(state.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
  it("fails closed if listing or expiring existing sessions fails", async () => {
    state.stripe.checkout.sessions.list.mockImplementationOnce(() => (async function* () {
      throw new Error("Isolated fixture: list failed");
    })());
    await request(app).post("/api/billing/checkout").send({ plan_key: "professional" }).expect(502);
    expect(state.stripe.checkout.sessions.create).not.toHaveBeenCalled();
    await request(app).post("/api/billing/checkout").send({ plan_key: "professional" }).expect(200);
    state.stripe.checkout.sessions.expire.mockRejectedValueOnce(new Error("Isolated fixture: expire failed"));
    await request(app).post("/api/billing/checkout").send({ plan_key: "professional", interval: "annual" }).expect(502);
    expect(state.stripe.checkout.sessions.create).toHaveBeenCalledOnce();
  });
  it.each(["monthly", "annual"])("uses a valid portal configuration for an existing subscription's %s upgrade", async interval => {
    state.tenant.stripe_subscription_status = "active";
    state.tenant.stripe_subscription_id = "sub_fixture";
    state.subscription.items.data[0].price.id = "price_starter";
    const price = interval === "annual" ? "price_annual" : "price_monthly";
    const response = await request(app).post("/api/billing/upgrade").send({ plan_key: "professional", interval }).expect(200);
    expect(response.body.url).toBe("https://billing.stripe.com/fixture");
    expect(state.stripe.billingPortal.configurations.create).toHaveBeenCalledWith({
      features: {
        payment_method_update: { enabled: true },
        subscription_update: {
          enabled: true,
          default_allowed_updates: ["price"],
          proration_behavior: "always_invoice",
          products: [{ product: "prod_fixture", prices: [price] }],
        },
      },
    }, { idempotencyKey: `ceeda-upgrade-confirm-with-payment-method-${price}` });
    expect(state.stripe.billingPortal.sessions.create).toHaveBeenCalledWith(expect.objectContaining({
      customer: "cus_fixture",
      configuration: "bpc_fixture",
      flow_data: expect.objectContaining({
        type: "subscription_update_confirm",
        subscription_update_confirm: {
          subscription: "sub_fixture", items: [{ id: "si_fixture", price, quantity: 1 }],
        },
      }),
    }));
    expect(state.stripe.checkout.sessions.create).not.toHaveBeenCalled();
    expect(state.stripe.subscriptions.list).not.toHaveBeenCalled();
  });
  it("refreshes an already-paid matching plan without creating a no-op portal session or charging again", async () => {
    state.tenant.stripe_subscription_status = "active";
    state.tenant.stripe_subscription_id = "sub_fixture";
    const response = await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" }).expect(200);
    expect(response.body).toMatchObject({ unchanged: true, plan_active: true });
    expect(response.body.message).toContain("already active");
    expect(response.body.url).toBeUndefined();
    expect(state.tenant.plan).toBe("professional");
    expect(state.invalidate).toHaveBeenCalledWith("billing-fixture");
    expect(state.stripe.billingPortal.configurations.create).not.toHaveBeenCalled();
    expect(state.stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
    expect(state.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
  it.each(["trialing", "past_due", "incomplete"])("does not unlock an already-selected %s subscription", async status => {
    state.tenant.stripe_subscription_status = status;
    state.tenant.stripe_subscription_id = "sub_fixture";
    state.subscription.status = status;
    const response = await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" }).expect(200);
    expect(response.body).toMatchObject({ unchanged: true, plan_active: false });
    expect(response.body.message).toContain("Manage billing");
    expect(state.tenant.plan).toBe("starter");
    expect(state.stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
    expect(state.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
  it.each(["unpaid", "different_price", "pending_update"])("does not mistake a %s invoice for an already-paid upgrade", async scenario => {
    state.tenant.stripe_subscription_status = "active";
    state.tenant.stripe_subscription_id = "sub_fixture";
    if (scenario === "unpaid") state.invoice.status = "open";
    if (scenario === "different_price") state.lines[0].pricing.price_details.price = "price_starter";
    if (scenario === "pending_update") state.subscription.pending_update = {};
    const response = await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" }).expect(200);
    expect(response.body).toMatchObject({ unchanged: true, plan_active: false });
    expect(state.tenant.plan).toBe("starter");
    expect(state.tenant.status).not.toBe("active");
    expect(state.stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
  });
  it("does not reconcile a subscription belonging to a different customer", async () => {
    state.tenant.stripe_subscription_status = "active";
    state.tenant.stripe_subscription_id = "sub_fixture";
    state.subscription.customer = "cus_someone_else";
    await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" }).expect(409);
    expect(state.values).toHaveLength(0);
    expect(state.stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
  });
  it("requires review rather than silently changing an existing subscription's quantity", async () => {
    state.tenant.stripe_subscription_status = "active";
    state.tenant.stripe_subscription_id = "sub_fixture";
    state.subscription.items.data[0].quantity = 2;
    await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" }).expect(409);
    expect(state.stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
    expect(state.values).toHaveLength(0);
  });
  it.each(["admin", "technician", "service_advisor"])("rejects %s before creating Checkout", async role => {
    state.role = role;
    expect((await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" })).status).toBe(403);
    expect(state.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
  it("rejects an unavailable plan or missing price without creating Checkout", async () => {
    state.plan = null;
    expect((await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" })).status).toBe(404);
    state.plan = { plan_key: "professional", monthly_job_limit: null };
    expect((await request(app).post("/api/billing/upgrade").send({ plan_key: "professional" })).status).toBe(409);
    expect(state.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
  it("rejects upgrading to a plan that still has a monthly job limit", async () => {
    state.plan = { plan_key: "ceeda", monthly_job_limit: 30, stripe_monthly_price_id: "price_monthly", stripe_annual_price_id: "price_annual" };
    expect((await request(app).post("/api/billing/upgrade").send({ plan_key: "ceeda" })).status).toBe(400);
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
