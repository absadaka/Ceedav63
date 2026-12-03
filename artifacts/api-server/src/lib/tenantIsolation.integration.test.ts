import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import {
  db, pool, tenantsTable, usersTable, sessionsTable, clientsTable, vehiclesTable,
  jobsTable, quotationsTable, quoteLineItemsTable, quoteAdvancePaymentsTable,
  invoicesTable, invoiceLineItemsTable, featureFlagsTable,
} from "@workspace/db";
import { developmentConnectionConfig } from "../../../../lib/db/src/connectionConfig";
import { tenantMiddleware } from "../middleware/requireTenant";
import adminRouter, { issueAdminSessionCookie } from "../routes/admin";
import router from "../routes/index";
import { createDocToken } from "./docToken";

// Real HTTP middleware and database queries; all records are synthetic and owned
// by these fixtures. Never touch the existing development workshop snapshot.
developmentConnectionConfig();
const tenantId = randomUUID(), foreignTenantId = randomUUID();
const slug = `isolation-${tenantId}`;
const flagKey = `isolation-${randomUUID()}`;
const tokens: Record<string, string> = {};
const cookies: Record<string, string> = {};
const platformIds: string[] = [];
let client: any, foreignClient: any, vehicle: any, foreignVehicle: any;
let quote: any, foreignQuote: any, invoice: any, foreignInvoice: any, job: any, foreignJob: any;
const app = express();
app.use(express.json(), cookieParser());
app.use((req: any, _res, next) => { req.log = { error() {}, warn() {}, info() {} }; next(); });
app.use("/api", adminRouter, tenantMiddleware, router);
const call = (role: string, method: string, path: string, body?: any) =>
  (request(app) as any)[method](`/api${path}?tenant=${slug}`)
    .set("x-session-token", tokens[role]).send(body);
const adminCall = (role: string, method: string, path: string, body?: any) =>
  (request(app) as any)[method](`/api${path}`).set("Cookie", cookies[role]).send(body);

beforeAll(async () => {
  await db.insert(tenantsTable).values([
    { id: tenantId, slug, name: "Isolation fixture", status: "active" },
    { id: foreignTenantId, slug: `foreign-${slug}`, name: "Foreign isolation fixture", status: "active" },
  ]);
  for (const role of ["owner", "admin", "cashier", "service_advisor", "parts_manager", "receptionist",
    "platform_admin", "platform_support", "platform_readonly", "platform_finance"]) {
    const platform = role.startsWith("platform_");
    const [user] = await db.insert(usersTable).values({
      tenant_id: platform ? null : tenantId, email: `${role}-${randomUUID()}@example.invalid`,
      name: "Isolation fixture", role: role as any, is_active: true,
    }).returning();
    if (platform) {
      platformIds.push(user.id);
      issueAdminSessionCookie({ cookie(name, value) { cookies[role] = `${name}=${value}`; } }, user.id);
    } else {
      tokens[role] = randomBytes(32).toString("hex");
      await db.insert(sessionsTable).values({
        user_id: user.id, token_hash: createHash("sha256").update(tokens[role]).digest("hex"),
        expires_at: new Date(Date.now() + 3600000),
      });
    }
  }
  [client, foreignClient] = await db.insert(clientsTable).values([
    { tenant_id: tenantId, name: "Local customer" },
    { tenant_id: foreignTenantId, name: "Private foreign customer", phone: "foreign-phone", email: "private@example.invalid" },
  ]).returning();
  [vehicle, foreignVehicle] = await db.insert(vehiclesTable).values([
    { tenant_id: tenantId, client_id: client.id, plate: "LOCAL" },
    { tenant_id: foreignTenantId, client_id: foreignClient.id, plate: "PRIVATE-PLATE", vin: "PRIVATE-VIN" },
  ]).returning();
  [quote, foreignQuote] = await db.insert(quotationsTable).values([
    { tenant_id: tenantId, seq: 1, ref: "LOCAL-Q", internal_note: "Local terms" },
    { tenant_id: foreignTenantId, seq: 1, ref: "FOREIGN-Q", internal_note: "Private quotation terms" },
  ]).returning();
  for (const q of [quote, foreignQuote]) {
    await db.insert(quoteLineItemsTable).values({ quotation_id: q.id, description: `${q.ref} private line`, line_total: "50" });
    await db.insert(quoteAdvancePaymentsTable).values({ tenant_id: q.tenant_id, quotation_id: q.id, amount: "10", reference: `${q.ref} payment` });
  }
  [invoice, foreignInvoice] = await db.insert(invoicesTable).values([
    { tenant_id: tenantId, seq: 1, ref: "LOCAL-I", client_id: client.id, vehicle_id: vehicle.id },
    { tenant_id: foreignTenantId, seq: 1, ref: "FOREIGN-I", subtotal: "33", total: "33" },
  ]).returning();
  [job] = await db.insert(jobsTable).values({
    tenant_id: tenantId, seq: 1, ref: "LOCAL-J", type: "service_job", quotation_id: quote.id,
  }).returning();
  [foreignJob] = await db.insert(jobsTable).values({
    tenant_id: foreignTenantId, seq: 1, ref: "FOREIGN-J", type: "service_job", quotation_id: foreignQuote.id,
  }).returning();
  await db.insert(featureFlagsTable).values({ key: flagKey, label: "Isolation fixture", enabled: false });
}, 30000);

afterAll(async () => {
  await db.delete(featureFlagsTable).where(eq(featureFlagsTable.key, flagKey));
  await db.delete(tenantsTable).where(inArray(tenantsTable.id, [tenantId, foreignTenantId]));
  if (platformIds.length) await db.delete(usersTable).where(inArray(usersTable.id, platformIds));
  await pool.end();
}, 30000);

describe.sequential("platform role boundaries", () => {
  for (const role of ["platform_support", "platform_readonly", "platform_finance"]) {
    it(`${role} cannot change plans, status, trials or flags`, async () => {
      const [before] = await db.select().from(tenantsTable).where(eq(tenantsTable.id, tenantId));
      await adminCall(role, "patch", `/admin/tenants/${tenantId}`, { plan: "enterprise", status: "suspended", trial_ends_at: "2099-01-01" }).expect(403);
      // Express routes are case insensitive; the role check must run here too.
      await adminCall(role, "patch", `/ADMIN/FLAGS/${flagKey}`, { enabled: true }).expect(403);
      const [after] = await db.select().from(tenantsTable).where(eq(tenantsTable.id, tenantId));
      expect(after).toEqual(before);
      const [flag] = await db.select().from(featureFlagsTable).where(eq(featureFlagsTable.key, flagKey));
      expect(flag.enabled).toBe(false);
    });
  }
  for (const role of ["platform_readonly", "platform_finance"]) {
    it(`${role} cannot impersonate`, async () => {
      await adminCall(role, "post", "/ADMIN/IMPERSONATE", { tenant_slug: slug, reason: "Fixture" }).expect(403);
    });
  }
  for (const role of ["platform_admin", "platform_support"]) {
    it(`${role} retains support impersonation`, async () => {
      await adminCall(role, "post", "/admin/impersonate", { tenant_slug: slug, reason: "Fixture support" }).expect(200);
    });
  }
  it("platform admin retains plan and flag changes", async () => {
    await adminCall("platform_admin", "patch", `/admin/tenants/${tenantId}`, { plan: "starter" }).expect(200);
    await adminCall("platform_admin", "patch", `/admin/flags/${flagKey}`, { enabled: true }).expect(200);
    await db.update(featureFlagsTable).set({ enabled: false }).where(eq(featureFlagsTable.key, flagKey));
  });
});

describe.sequential("invoice authorization and tenant links", () => {
  for (const [method, path] of [
    ["post", "/invoices"], ["put", "/invoices/00000000-0000-0000-0000-000000000000"],
    ["post", "/invoices/from-job/00000000-0000-0000-0000-000000000000"],
    ["post", "/invoices/00000000-0000-0000-0000-000000000000/lines"],
    ["delete", "/invoices/00000000-0000-0000-0000-000000000000/lines/00000000-0000-0000-0000-000000000000"],
    ["post", "/invoices/00000000-0000-0000-0000-000000000000/send"],
    ["post", "/invoices/00000000-0000-0000-0000-000000000000/sync"],
    ["post", "/invoices/00000000-0000-0000-0000-000000000000/sync-from-quotation"],
    ["get", "/invoices"], ["get", "/invoices/00000000-0000-0000-0000-000000000000/pdf-token"],
  ]) {
    it(`receptionist cannot ${method} ${path}`, async () => {
      await call("receptionist", method, path, { notes: "Unauthorized", description: "Unauthorized", qty: "1", unit_price: "99" }).expect(403);
    });
  }
  for (const role of ["owner", "admin", "cashier", "service_advisor", "parts_manager"]) {
    it(`${role} retains invoice creation and editing`, async () => {
      const created = await call(role, "post", "/invoices", { client_id: client.id, vehicle_id: vehicle.id }).expect(201);
      await call(role, "put", `/invoices/${created.body.invoice.id}`, { notes: "Allowed", client_id: client.id }).expect(200);
    });
  }
  for (const key of ["client_id", "vehicle_id", "quotation_id", "job_id"]) {
    it(`rejects foreign invoice ${key} and nonexistent IDs without creating records`, async () => {
      const foreign = { client_id: foreignClient.id, vehicle_id: foreignVehicle.id, quotation_id: foreignQuote.id, job_id: foreignJob.id };
      await call("owner", "post", "/invoices", { [key]: foreign[key as keyof typeof foreign] }).expect(400);
      await call("owner", "post", "/invoices", { [key]: randomUUID() }).expect(400);
    });
  }
  it("rejects foreign invoice customer/vehicle updates without changing the invoice", async () => {
    for (const [key, id] of [["client_id", foreignClient.id], ["vehicle_id", foreignVehicle.id]]) {
      await call("owner", "put", `/invoices/${invoice.id}`, { [key]: id, discount: "100" }).expect(400);
    }
    const [unchanged] = await db.select().from(invoicesTable).where(eq(invoicesTable.id, invoice.id));
    expect(unchanged.client_id).toBe(client.id);
    expect(unchanged.vehicle_id).toBe(vehicle.id);
    expect(unchanged.discount).toBe("0.00");
  });
  it("does not recalculate or return another tenant's invoice on PUT", async () => {
    await call("owner", "put", `/invoices/${foreignInvoice.id}`, { discount: "100" }).expect(404);
    const [unchanged] = await db.select().from(invoicesTable).where(eq(invoicesTable.id, foreignInvoice.id));
    expect(unchanged).toEqual(foreignInvoice);
  });
  it("preserves signed public PDF access, without bypassing authenticated role checks", async () => {
    const path = `/api/invoices/${invoice.id}/pdf?tenant=${slug}`;
    await request(app).get(path).expect(403);
    const token = createDocToken("invoice", invoice.id, tenantId);
    await request(app).get(`${path}&doc_token=${token}`).expect(200);
    await request(app).get(`${path}&doc_token=${token}`).set("x-session-token", tokens.receptionist).expect(403);
  });
  it("does not expose customer/vehicle details through legacy foreign links", async () => {
    await db.update(invoicesTable).set({ client_id: foreignClient.id, vehicle_id: foreignVehicle.id }).where(eq(invoicesTable.id, invoice.id));
    const detail = await call("owner", "get", `/invoices/${invoice.id}`).expect(200);
    expect(detail.body.invoice.client_name).toBeNull();
    expect(detail.body.invoice.client_phone).toBeNull();
    expect(detail.body.invoice.client_email).toBeNull();
    expect(detail.body.invoice.plate_number).toBeNull();
    const list = await call("owner", "get", "/invoices").expect(200);
    expect(JSON.stringify(list.body)).not.toContain("Private foreign customer");
    await db.update(invoicesTable).set({ client_id: client.id, vehicle_id: vehicle.id }).where(eq(invoicesTable.id, invoice.id));
  });
  it("does not copy foreign quotation lines through legacy invoice sync", async () => {
    await db.update(invoicesTable).set({ quotation_id: foreignQuote.id }).where(eq(invoicesTable.id, invoice.id));
    await call("owner", "post", `/invoices/${invoice.id}/sync-from-quotation`).expect(400);
    await call("owner", "post", `/invoices/${invoice.id}/sync`).expect(400);
    const lines = await db.select().from(invoiceLineItemsTable).where(eq(invoiceLineItemsTable.invoice_id, invoice.id));
    expect(lines).toEqual([]);
    await db.update(invoicesTable).set({ quotation_id: null }).where(eq(invoicesTable.id, invoice.id));
  });
});

describe.sequential("job quotation isolation", () => {
  it("rejects foreign and missing quotations before creating a job", async () => {
    for (const id of [foreignQuote.id, randomUUID()]) {
      await call("owner", "post", "/jobs", { quotation_id: id, type: "service_job" }).expect(400);
    }
    const jobs = await db.select().from(jobsTable).where(eq(jobsTable.tenant_id, tenantId));
    expect(jobs).toHaveLength(1);
  });
  it("allows a same-tenant quotation and returns its lines and advances", async () => {
    const created = await call("owner", "post", "/jobs", { quotation_id: quote.id, type: "service_job" }).expect(201);
    expect(created.body.job.quotation_id).toBe(quote.id);
    const response = await call("owner", "get", `/jobs/${job.id}`).expect(200);
    expect(response.body.quotation.id).toBe(quote.id);
    expect(response.body.quoteLineItems).toHaveLength(1);
    expect(response.body.quoteAdvancePayments).toHaveLength(1);
  });
  it("hides quotations, lines and advance payments from legacy foreign links", async () => {
    await db.update(jobsTable).set({ quotation_id: foreignQuote.id }).where(and(eq(jobsTable.id, job.id), eq(jobsTable.tenant_id, tenantId)));
    const response = await call("owner", "get", `/jobs/${job.id}`).expect(200);
    expect(response.body.quotation).toBeNull();
    expect(response.body.quoteLineItems).toEqual([]);
    expect(response.body.quoteAdvancePayments).toEqual([]);
    expect(response.body.quoteTotalPaid).toBe(0);
    expect(JSON.stringify(response.body)).not.toContain("Private quotation terms");
    expect(JSON.stringify(response.body)).not.toContain("FOREIGN-Q private line");
  });
});
