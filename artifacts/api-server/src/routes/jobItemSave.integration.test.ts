import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, pool, tenantsTable, usersTable, jobsTable, jobPartsTable, jobStatusHistoryTable, catalogItemsTable,
  quotationsTable, quoteLineItemsTable, jobNotesTable, invoicesTable, invoiceLineItemsTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import { logger } from "../lib/logger.js";
import router from "./index.js";

const run = process.env.RUN_JOB_ITEM_SAVE_INTEGRATION === "1" ? describe : describe.skip;
run("efficient service and parts additions preserve workflow and billing", () => {
  const tenantId = randomUUID(), otherTenantId = randomUUID();
  let admin: any, advisor: any, manual: any, quoted: any, billed: any, foreignJob: any, localCatalog: any, foreignCatalog: any, quote: any, invoice: any;
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    const actor = req.get("x-fixture-role") === "advisor" ? advisor : admin;
    req.user = { id: actor.id, role: actor.role, tenantId, name: actor.name };
    req.tenant = { id: tenantId, slug: `save-fixture-${tenantId}` }; req.log = logger; next();
  });
  app.use(router);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(err.status ?? 500).json({ error: err.message }));
  const call = (jobId: string, body: object, role = "admin") =>
    request(app).post(`/jobs/${jobId}/parts?tenant=save-fixture-${tenantId}`).set("x-fixture-role", role).send(body);
  beforeAll(async () => {
    expect(databaseConnectionConfig().environment).toBe("development");
    await db.insert(tenantsTable).values([
      { id: tenantId, name: "Item save fixture", slug: `save-fixture-${tenantId}` },
      { id: otherTenantId, name: "Other item fixture", slug: `save-fixture-${otherTenantId}` },
    ]);
    [admin, advisor] = await db.insert(usersTable).values(["admin", "service_advisor"].map(role => ({
      tenant_id: tenantId, name: `Item fixture ${role}`, role: role as any, email: `${randomUUID()}@example.invalid`,
    }))).returning();
    [localCatalog, foreignCatalog] = await db.insert(catalogItemsTable).values([
      { tenant_id: tenantId, name: "Catalog service", type: "labour", unit_price: "80" },
      { tenant_id: otherTenantId, name: "Private other workshop service", type: "labour", unit_price: "10" },
    ]).returning();
    [quote] = await db.insert(quotationsTable).values({ tenant_id: tenantId, seq: 1, ref: "QT-SAVE", status: "approved",
      approved_at: new Date(), subtotal: "100", total: "105", tax_rate: "5", tax_amount: "5" }).returning();
    [manual, quoted, billed] = await db.insert(jobsTable).values([
      { tenant_id: tenantId, seq: 1, ref: "JC-MANUAL", type: "service_job", status: "on_hold" },
      { tenant_id: tenantId, seq: 2, ref: "JC-QUOTED", type: "service_job", status: "qc", quotation_id: quote.id },
      { tenant_id: tenantId, seq: 3, ref: "JC-BILLED", type: "service_job", status: "completed" },
    ]).returning();
    [foreignJob] = await db.insert(jobsTable).values({ tenant_id: otherTenantId, seq: 1, ref: "JC-FOREIGN", type: "service_job", status: "qc" }).returning();
    await db.insert(jobStatusHistoryTable).values({ tenant_id: tenantId, job_id: manual.id, from_status: "on_hold", to_status: "on_hold",
      note: "Force Inspection by Item fixture admin: synthetic manual inspection", changed_by: admin.id });
    await db.insert(jobPartsTable).values({ tenant_id: tenantId, job_id: quoted.id, description: "Existing service", qty: "1", unit_price: "100", line_total: "100" });
    await db.insert(quoteLineItemsTable).values({ quotation_id: quote.id, description: "Existing service", qty: "1", unit_price: "100", line_total: "100" });
    [invoice] = await db.insert(invoicesTable).values({ tenant_id: tenantId, seq: 1, ref: "INV-SAVE", job_id: billed.id, status: "draft" }).returning();
  });
  afterAll(async () => {
    await db.delete(tenantsTable).where(eq(tenantsTable.id, tenantId));
    await db.delete(tenantsTable).where(eq(tenantsTable.id, otherTenantId));
    await pool.end();
  });
  it("returns the committed catalog-priced row without exposing the internal invoice check", async () => {
    const start = performance.now();
    const response = await call(manual.id, { description: "Catalog service", qty: "2", unit_price: "85", catalog_item_id: localCatalog.id }).expect(201);
    process.stdout.write(`SERVICE_SAVE_FIXTURE_MS=${Math.round(performance.now() - start)}\n`);
    expect(response.body.part).toMatchObject({ job_id: manual.id, tenant_id: tenantId, qty: "2.00", unit_price: "85.00", line_total: "170.00", catalog_item_id: localCatalog.id });
    expect(response.body.part).not.toHaveProperty("hasSyncableInvoices");
    const [saved] = await db.select().from(jobPartsTable).where(eq(jobPartsTable.id, response.body.part.id));
    expect(saved.line_total).toBe("170.00");
  });
  it("serializes simultaneous additions so neither row is lost or given the same order", async () => {
    const results = await Promise.all([
      call(manual.id, { description: "Concurrent A", qty: "1", unit_price: "10" }).expect(201),
      call(manual.id, { description: "Concurrent B", qty: "1", unit_price: "20" }).expect(201),
    ]);
    expect(new Set(results.map(r => r.body.part.sort_order)).size).toBe(2);
    expect(await db.select().from(jobPartsTable).where(eq(jobPartsTable.job_id, manual.id))).toHaveLength(3);
  });
  it("keeps tenant, catalog and approved-inspection permission checks", async () => {
    await call(foreignJob.id, { description: "Wrong job", qty: "1", unit_price: "10" }).expect(404);
    await call(manual.id, { description: "Wrong catalog", qty: "1", unit_price: "10", catalog_item_id: foreignCatalog.id }).expect(400);
    await call(quoted.id, { description: "Unauthorized work", qty: "1", unit_price: "10" }, "advisor").expect(403);
    await call(manual.id, { description: "Invalid qty", qty: "0", unit_price: "10" }).expect(400);
    const [unforced] = await db.insert(jobsTable).values({ tenant_id: tenantId, seq: 4, ref: "JC-WAITING", type: "service_job", status: "on_hold" }).returning();
    await call(unforced.id, { description: "Premature work", qty: "1", unit_price: "10" }).expect(409);
  });
  it("synchronizes the quotation once, revokes approval and retains its accepted snapshot", async () => {
    await call(quoted.id, { description: "New service", qty: "2", unit_price: "25" }).expect(201);
    const [updated] = await db.select().from(quotationsTable).where(eq(quotationsTable.id, quote.id));
    expect(updated).toMatchObject({ status: "draft", approved_at: null, subtotal: "150.00", tax_amount: "7.50", total: "157.50" });
    const lines = await db.select().from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quotation_id, quote.id));
    expect(lines).toHaveLength(2);
    expect(lines.find(line => line.description === "New service")?.line_total).toBe("50.00");
    const revisions = await db.select().from(jobNotesTable).where(and(eq(jobNotesTable.job_id, quoted.id), eq(jobNotesTable.type, "quotation_revision")));
    expect(revisions).toHaveLength(1);
    const revision = JSON.parse(revisions[0].note);
    expect(revision.wasApproved).toBe(true);
    expect(revision.previousQuotation.total).toBe("105.00");
    expect(revision.previousQuotation.lines).toHaveLength(1);
  });
  it("still updates an existing draft invoice before responding", async () => {
    await call(billed.id, { description: "Invoiced service", qty: "2", unit_price: "30" }).expect(201);
    const lines = await db.select().from(invoiceLineItemsTable).where(eq(invoiceLineItemsTable.invoice_id, invoice.id));
    expect(lines.some(line => line.description === "Invoiced service" && line.line_total === "60.00")).toBe(true);
    const [updated] = await db.select().from(invoicesTable).where(eq(invoicesTable.id, invoice.id));
    expect(updated.subtotal).toBe("60.00");
  });
  it("preserves duplicate existing quote lines when using the add-only fast path", async () => {
    const before = await db.select().from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quotation_id, quote.id));
    await call(quoted.id, { description: "Existing service", qty: "1", unit_price: "15" }).expect(201);
    await call(quoted.id, { description: "Existing service", qty: "1", unit_price: "20" }).expect(201);
    const after = await db.select().from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quotation_id, quote.id));
    expect(after).toHaveLength(before.length + 2);
    for (const old of before) expect(after.find(line => line.id === old.id)).toEqual(old);
    expect(after.filter(line => line.description === "Existing service")).toHaveLength(3);
    const [updated] = await db.select().from(quotationsTable).where(eq(quotationsTable.id, quote.id));
    expect(updated.subtotal).toBe("185.00");
  });
});
