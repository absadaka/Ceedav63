import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import express from "express";
import request from "supertest";
import { eq, sql } from "drizzle-orm";
import { db, pool, tenantsTable, usersTable, sessionsTable, jobsTable, bookingsTable, quotationsTable, planCatalogTable } from "@workspace/db";
import { developmentConnectionConfig } from "../../../../lib/db/src/connectionConfig";
import router from "../routes/index";
import { tenantMiddleware } from "../middleware/requireTenant";
import { getJobUsage } from "./jobAllowance";
import { syncSubscriptionEntitlement, hasPaidPrice } from "../services/subscriptionEntitlement";
import { invalidateTenantSlug } from "./authCache";

developmentConnectionConfig();
const tenantId = randomUUID(), slug = `quota-test-${tenantId}`, planKey = `unlimited_test_${tenantId}`;
try {
  await db.insert(tenantsTable).values({ id: tenantId, slug, name: "Isolated allowance fixture", plan: "starter", timezone: "Asia/Dubai" });
  const [owner, admin] = await db.insert(usersTable).values(["owner", "admin"].map((role: any) => ({
    tenant_id: tenantId, role, name: `Fixture ${role}`, email: `${randomUUID()}@example.invalid`,
  }))).returning();
  const tokens = new Map<string, string>();
  for (const person of [owner, admin]) {
    const token = randomUUID(); tokens.set(person.id, token);
    await db.insert(sessionsTable).values({ user_id: person.id, token_hash: createHash("sha256").update(token).digest("hex"), expires_at: new Date(Date.now() + 3600000) });
  }
  await db.insert(jobsTable).values(Array.from({ length: 29 }, (_, i) => ({
    tenant_id: tenantId, seq: i + 1, ref: `QUOTA-${i}`, type: i % 2 ? "quick_repair" : "service_job", status: "new" as const,
  })));
  const [inspection] = await db.insert(jobsTable).values({
    tenant_id: tenantId, seq: 100, ref: "QUOTA-OLD", type: "inspection", status: "delivered",
    created_at: new Date("2020-01-01"),
  }).returning();
  const [booking] = await db.insert(bookingsTable).values({ tenant_id: tenantId, seq: 1, ref: "BK-QUOTA", scheduled_at: new Date(), status: "confirmed" }).returning();
  const [quote] = await db.insert(quotationsTable).values({ tenant_id: tenantId, seq: 1, ref: "QT-QUOTA", status: "approved" }).returning();
  const app = express(); app.use(express.json()); app.use(tenantMiddleware); app.use(router);
  const call = (method: "get" | "post" | "delete", path: string, person = owner) =>
    request(app)[method](`${path}?tenant=${slug}`).set("x-session-token", tokens.get(person.id)!);
  assert.equal((await getJobUsage(tenantId)).used, 29);
  const attempts = await Promise.all([0, 1].map(() => call("post", "/jobs").send({ type: "service_job" })));
  assert.deepEqual(attempts.map(r => r.status).sort(), [201, 402], "Only one concurrent 30th job succeeds");
  const created = attempts.find(r => r.status === 201)!.body.job;
  assert.equal((await getJobUsage(tenantId)).used, 30);
  await call("get", `/jobs/${created.id}`).expect(200);
  for (const [path, body] of [
    ["/jobs", { type: "quick_repair" }],
    [`/bookings/${booking.id}/status`, { status: "checked_in" }],
    [`/quotations/${quote.id}/convert`, {}],
    [`/jobs/${inspection.id}/convert-to-job`, {}],
    [`/jobs/${inspection.id}/comeback`, { confirmed: true, reason: "Warranty fixture" }],
  ] as const) {
    const response = await call("post", path).send(body).expect(402);
    assert.equal(response.body.code, "job_limit_reached", path);
  }
  assert.equal((await db.select().from(bookingsTable).where(eq(bookingsTable.id, booking.id)))[0].status, "confirmed");
  assert.equal((await db.select().from(quotationsTable).where(eq(quotationsTable.id, quote.id)))[0].converted_job_id, null);
  await call("delete", `/jobs/${created.id}`).expect(200);
  await call("post", "/jobs").send({ type: "service_job" }).expect(402);
  await call("post", "/billing/upgrade", admin).send({ plan_key: "professional", interval: "monthly" }).expect(403);
  assert.equal((await call("get", "/billing/usage").expect(200)).body.can_create, false);

  if (process.env.RUN_ALLOWANCE_BROWSER === "1") {
    const fixture = { owner: { id: owner.id, name: owner.name, email: owner.email, role: owner.role, tenantId, tenantSlug: slug, sessionToken: tokens.get(owner.id) },
      admin: { id: admin.id, name: admin.name, email: admin.email, role: admin.role, tenantId, tenantSlug: slug, sessionToken: tokens.get(admin.id) } };
    const child = spawn("node", ["../../artifacts/web-app/tests/job-allowance.browser.test.mjs"], { stdio: "inherit", env: { ...process.env, ALLOWANCE_FIXTURE: JSON.stringify(fixture) } });
    const [code] = await once(child, "exit"); assert.equal(code, 0);
  }

  const priceId = `price_fixture_${tenantId}`, subscriptionId = `sub_fixture_${tenantId}`, customerId = `cus_fixture_${tenantId}`;
  await db.insert(planCatalogTable).values({ plan_key: planKey, name: "Isolated paid plan", stripe_monthly_price_id: priceId, is_active: false });
  await db.update(tenantsTable).set({ stripe_customer_id: customerId, stripe_subscription_id: subscriptionId, stripe_subscription_status: "active" }).where(eq(tenantsTable.id, tenantId));
  const sub: any = { id: subscriptionId, customer: customerId, status: "active", metadata: { tenant_id: tenantId, plan_key: "professional" }, items: { data: [{ price: { id: priceId } }] }, latest_invoice: { id: "in_fixture", status: "open" } };
  const stripe = { subscriptions: { retrieve: async () => sub }, invoices: { listLineItems: async () => ({ data: [{ pricing: { price_details: { price: priceId } }, amount: 100 }] }) } };
  await syncSubscriptionEntitlement(stripe, subscriptionId);
  assert.equal((await getJobUsage(tenantId)).plan, "starter", "Unpaid upgrade metadata does not unlock");
  assert.equal(hasPaidPrice(sub, { status: "paid" }, [{ price: { id: "price_old" }, amount: 100 }]), false, "Old paid invoice does not prove new price paid");
  sub.latest_invoice.status = "paid";
  await syncSubscriptionEntitlement(stripe, subscriptionId);
  await syncSubscriptionEntitlement(stripe, subscriptionId);
  assert.equal((await getJobUsage(tenantId)).limit, null, "Verified paid mapped plan unlocks unlimited");
  await call("post", "/jobs").send({ type: "service_job" }).expect(201);
  await db.update(tenantsTable).set({ plan: "starter" }).where(eq(tenantsTable.id, tenantId));
  invalidateTenantSlug(slug);
  await db.update(jobsTable).set({ created_at: new Date("2020-01-01") }).where(eq(jobsTable.tenant_id, tenantId));
  await db.execute(sql`UPDATE monthly_job_usage SET month_start='2020-01-01' WHERE tenant_id=${tenantId}`);
  assert.equal((await getJobUsage(tenantId)).used, 0, "Previous month usage does not carry over");
  await call("post", "/jobs").send({ type: "service_job" }).expect(201);
  console.log("PASS concurrent 30/31 boundary, every creation route, preserved existing work, deletion resistance, month reset, owner gate, unpaid/replayed/paid upgrade.");
} finally {
  await db.delete(tenantsTable).where(eq(tenantsTable.id, tenantId));
  await db.delete(planCatalogTable).where(eq(planCatalogTable.plan_key, planKey));
  await pool.end();
}
