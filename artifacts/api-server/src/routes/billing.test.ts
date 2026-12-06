import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const fixture = vi.hoisted(() => ({
  tenant: {} as any,
  plans: [] as any[],
  tenantTable: { id: "tenant_id" },
  planTable: { plan_key: "plan_key", is_active: "is_active" },
  selectedPlan: "starter",
  usage: vi.fn(),
  customer: vi.fn(),
  checkout: vi.fn(),
  portal: vi.fn(),
  role: "owner" as string | null,
}));
vi.mock("@workspace/db", () => {
  const db = {
    transaction: async (fn: any) => fn(db),
    execute: vi.fn(),
    select: () => ({ from: (table: unknown) => ({
      where: () => ({ limit: async () => table === fixture.tenantTable
        ? [fixture.tenant] : fixture.plans.filter(p => p.plan_key === fixture.selectedPlan) }),
    }) }),
    update: () => ({ set: () => ({ where: async () => {} }) }),
  };
  return { tenantsTable: fixture.tenantTable, planCatalogTable: fixture.planTable, db };
});
vi.mock("../lib/jobAllowance", () => ({ getJobUsage: fixture.usage }));
vi.mock("../services/stripeClient.js", () => ({
  getUncachableStripeClient: async () => ({
    customers: { create: fixture.customer },
    checkout: { sessions: {
      create: fixture.checkout,
      list: () => (async function* () {})(),
    } },
    subscriptions: { list: () => (async function* () {})() },
    billingPortal: { sessions: { create: fixture.portal } },
  }),
}));
import billingRouter from "./billing";

const app = express();
app.use(express.json(), (req: any, _res, next) => {
  req.tenant = { id: "workshop-fixture" };
  req.user = fixture.role ? { role: fixture.role, email: "owner@example.invalid" } : undefined;
  req.log = { error: vi.fn() };
  next();
});
app.use(billingRouter);

beforeEach(() => {
  vi.clearAllMocks();
  fixture.role = "owner";
  fixture.tenant = {
    id: "workshop-fixture", slug: "fixture", name: "Fixture", status: "trial",
    trial_ends_at: new Date(Date.now() + 14 * 86400000),
    stripe_customer_id: null, stripe_subscription_id: null, stripe_subscription_status: null,
  };
  fixture.plans = [
    { plan_key: "starter", monthly_price: "50.00", stripe_monthly_price_id: "price_starter_fixture" },
    { plan_key: "professional", monthly_price: "170.00", stripe_monthly_price_id: "price_professional_fixture" },
  ];
  fixture.selectedPlan = "starter";
  fixture.customer.mockResolvedValue({ id: "cus_fixture" });
  fixture.checkout.mockResolvedValue({ status: "open", url: "https://checkout.stripe.com/fixture" });
  fixture.portal.mockResolvedValue({ url: "https://billing.stripe.com/fixture" });
});

describe("billing is independent of usage", () => {
  it.each(["owner", "admin", "technician", "cashier", "service_advisor"])("lets %s read trial access without exposing payment details", async role => {
    fixture.role = role;
    fixture.tenant.trial_ends_at = new Date("2026-01-01T00:00:00Z");
    fixture.tenant.stripe_subscription_status = "trialing";
    const response = await request(app).get("/billing/access").expect(200);
    expect(response.body).toEqual({ status: "trial", trial_ends_at: "2026-01-01T00:00:00.000Z", view_only: true });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(fixture.customer).not.toHaveBeenCalled();
    expect(fixture.usage).not.toHaveBeenCalled();
  });
  it("requires sign-in to read trial access", async () => {
    fixture.role = null;
    await request(app).get("/billing/access").expect(401);
  });
  it("keeps an unexpired seven-day trial writable", async () => {
    fixture.tenant.trial_ends_at = new Date(Date.now() + 7 * 86400000);
    expect((await request(app).get("/billing/access").expect(200)).body.view_only).toBe(false);
  });
  it("does not grant a new trial after expiry when starting paid checkout", async () => {
    fixture.tenant.trial_ends_at = new Date("2026-01-01T00:00:00Z");
    await request(app).post("/billing/checkout").send({ plan_key: "starter" }).expect(200);
    expect(fixture.checkout.mock.calls[0][0].subscription_data).not.toHaveProperty("trial_end");
    expect(fixture.tenant.status).toBe("trial");
    expect((await request(app).get("/billing/access").expect(200)).body.view_only).toBe(true);
  });
  it("returns a friendly 503 without SQL when usage is broken", async () => {
    fixture.usage.mockRejectedValue(new Error("Failed query: SELECT secret FROM missing_table"));
    const response = await request(app).get("/billing/usage").expect(503);
    expect(response.body.error).toContain("Usage unavailable");
    expect(JSON.stringify(response.body)).not.toMatch(/SELECT|secret|missing_table/);
  });
  it.each(["starter", "professional"])("uses the catalog price and original trial for %s checkout", async plan => {
    fixture.selectedPlan = plan;
    fixture.usage.mockRejectedValue(new Error("Usage unavailable"));
    await request(app).post("/billing/checkout").send({ plan_key: plan }).expect(200);
    const input = fixture.checkout.mock.calls[0][0];
    expect(input.mode).toBe("subscription");
    expect(input.line_items).toEqual([{ price: `price_${plan}_fixture`, quantity: 1 }]);
    expect(input.subscription_data.trial_end).toBe(Math.floor(fixture.tenant.trial_ends_at.getTime() / 1000));
    expect(input.metadata.tenant_id).toBe(fixture.tenant.id);
    expect(fixture.usage).not.toHaveBeenCalled();
  });
  it("creates a customer on demand for Add card, even without any usage", async () => {
    await request(app).post("/billing/portal").send({ action: "payment_method_update" }).expect(200);
    expect(fixture.customer).toHaveBeenCalledOnce();
    expect(fixture.portal.mock.calls[0][0]).toMatchObject({
      customer: "cus_fixture", flow_data: { type: "payment_method_update" },
    });
    expect(fixture.usage).not.toHaveBeenCalled();
  });
  it("does not create a duplicate open subscription", async () => {
    fixture.tenant.stripe_subscription_status = "active";
    await request(app).post("/billing/checkout").send({ plan_key: "starter" }).expect(409);
    expect(fixture.checkout).not.toHaveBeenCalled();
  });
});
