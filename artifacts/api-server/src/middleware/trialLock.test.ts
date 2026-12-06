import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const fixture = vi.hoisted(() => ({
  cached: {} as any, fresh: {} as any, role: "owner",
  invalidate: vi.fn(), wrote: vi.fn(),
}));
vi.mock("../lib/authCache.js", () => ({
  getCachedSessionUserId: async () => "fixture-user",
  getCachedTenantBySlug: async () => fixture.cached,
  getCachedTenantUser: async () => ({
    id: "fixture-user", tenant_id: "fixture-tenant", role: fixture.role,
    is_active: true, name: "Fixture", email: "fixture@example.invalid",
  }),
  invalidateTenantSlug: fixture.invalidate,
}));
vi.mock("../lib/accountActivity.js", () => ({ recordAccountActivity: async () => {} }));
vi.mock("@workspace/db", () => ({
  tenantsTable: { id: "id", status: "status", trial_ends_at: "trial_ends_at", stripe_subscription_status: "stripe_subscription_status" },
  db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => [fixture.fresh] }) }) }) },
}));
import { tenantMiddleware } from "./requireTenant";

const app = express();
app.use(express.json(), tenantMiddleware);
app.use((req, res) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) fixture.wrote();
  res.json({ ok: true });
});
const call = (method: "get" | "post" | "patch" | "put" | "delete", path: string) =>
  request(app)[method](`${path}?tenant=fixture`).set("x-session-token", "fixture-token");

beforeEach(() => {
  vi.clearAllMocks();
  fixture.role = "owner";
  fixture.cached = {
    id: "fixture-tenant", slug: "fixture", status: "trial",
    trial_ends_at: new Date("2026-01-01T00:00:00Z"), stripe_subscription_status: null,
  };
  fixture.fresh = { ...fixture.cached };
});

describe("expired trial enforcement across workshop routes", () => {
  it.each(["owner", "admin", "technician", "cashier", "service_advisor"])("keeps %s reads but rejects writes", async role => {
    fixture.role = role;
    await call("get", "/jobs").expect(200);
    await call("get", "/clients").expect(200);
    await call("get", "/billing/access").expect(200);
    const response = await call("post", "/jobs").expect(402);
    expect(response.body.code).toBe("trial_expired");
    expect(fixture.wrote).not.toHaveBeenCalled();
  });
  it.each([
    ["post", "/bookings"], ["post", "/clients"], ["post", "/quotations"], ["post", "/invoices"],
    ["patch", "/jobs/fixture"], ["put", "/settings/logo"], ["delete", "/clients/fixture"],
    ["post", "/storage/uploads/request-url"], ["post", "/team/invite"],
  ] as const)("rejects %s %s before it writes", async (method, path) => {
    await call(method, path).expect(402);
    expect(fixture.wrote).not.toHaveBeenCalled();
  });
  it("allows Billing and Support so owners can recover access", async () => {
    await call("post", "/billing/checkout").expect(200);
    await call("post", "/support/tickets").expect(200);
    expect(fixture.wrote).toHaveBeenCalledTimes(2);
  });
  it("rechecks the database and accepts payment confirmed on a different server", async () => {
    fixture.fresh = { ...fixture.cached, status: "active", trial_ends_at: null, stripe_subscription_status: "active" };
    await call("post", "/jobs").expect(200);
    expect(fixture.invalidate).toHaveBeenCalledWith("fixture");
    expect(fixture.wrote).toHaveBeenCalledOnce();
  });
  it("does not unlock merely because Stripe is trialing", async () => {
    fixture.cached.stripe_subscription_status = fixture.fresh.stripe_subscription_status = "trialing";
    await call("post", "/jobs").expect(402);
    expect(fixture.wrote).not.toHaveBeenCalled();
  });
  it("leaves an existing promised trial deadline intact", async () => {
    fixture.cached.trial_ends_at = new Date(Date.now() + 13 * 86400000);
    await call("post", "/jobs").expect(200);
    expect(fixture.wrote).toHaveBeenCalledOnce();
  });
});
