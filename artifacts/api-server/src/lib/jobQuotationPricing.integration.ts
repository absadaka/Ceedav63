import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import {
  db, pool, tenantsTable, usersTable, jobsTable, jobPartsTable,
  catalogItemsTable, quotationsTable, quoteLineItemsTable, jobNotesTable,
} from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import router from "../routes/index.js";

assert.equal(databaseConnectionConfig().environment, "development");
const tenantId = randomUUID(), slug = `quote-pricing-${tenantId}`;
try {
  await db.insert(tenantsTable).values({ id: tenantId, slug, name: "Quotation pricing fixture" });
  const [owner] = await db.insert(usersTable).values({
    tenant_id: tenantId, role: "owner", name: "Fixture owner", email: `${randomUUID()}@example.invalid`,
  }).returning();
  const catalog = await db.insert(catalogItemsTable).values([
    { tenant_id: tenantId, type: "part", name: "Air Filter", unit_price: "66.11" },
    { tenant_id: tenantId, type: "part", name: "Air Filter", unit_price: "67.00" },
  ]).returning();
  const [job] = await db.insert(jobsTable).values({
    tenant_id: tenantId, seq: 1, ref: "JC-pricing", type: "service_job", status: "qc",
  }).returning();
  await db.insert(jobPartsTable).values([
    { description: "Oil service", unit_price: "150.00" },
    { description: "Engine Oil Filter", unit_price: "46.00" },
    { description: "Air Filter", unit_price: "67.00" },
    { description: "Serpentine Belt", unit_price: "118.00" },
  ].map((item, index) => ({
    ...item, tenant_id: tenantId, job_id: job.id, sort_order: index, qty: "1.00", line_total: item.unit_price,
  })));
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.user = { id: owner.id, role: owner.role, tenantId, name: owner.name };
    req.tenant = { id: tenantId, slug };
    next();
  });
  app.use(router);
  const create = () => request(app).post(`/quotations/from-job/${job.id}?tenant=${slug}`).send({});
  const sync = () => request(app).post(`/quotations/sync-from-job/${job.id}?tenant=${slug}`).send({});
  const created = await create().expect(201);
  const quoteId: string = created.body.quotation.id;
  const getQuote = async () => (await db.select().from(quotationsTable).where(eq(quotationsTable.id, quoteId)))[0];
  const getAir = async () => (await db.select().from(quoteLineItemsTable).where(and(
    eq(quoteLineItemsTable.quotation_id, quoteId), eq(quoteLineItemsTable.description, "Air Filter"),
  )))[0];
  assert.equal((await getAir()).unit_price, "67.00");
  assert.equal((await getAir()).catalog_item_id, null, "Duplicate names cannot invent a catalog identity.");
  assert.equal((await getQuote()).subtotal, "381.00");
  assert.equal((await getQuote()).total, "400.05");
  await db.update(catalogItemsTable).set({ unit_price: "99.00" }).where(eq(catalogItemsTable.id, catalog[1].id));
  const reused = await create().expect(200);
  assert.equal(reused.body.added, 0);
  assert.equal((await getAir()).unit_price, "67.00");
  await sync().expect(200);
  assert.equal((await getAir()).unit_price, "67.00");
  assert.equal((await getQuote()).subtotal, "381.00");

  // Explicit sync still uses the existing revision boundary, not a silent edit of approved prices.
  await db.update(quoteLineItemsTable).set({ unit_price: "66.11", line_total: "66.11" })
    .where(eq(quoteLineItemsTable.id, (await getAir()).id));
  await db.update(quotationsTable).set({
    status: "approved", approved_at: new Date(), subtotal: "380.11", tax_amount: "19.01", total: "399.12",
  }).where(eq(quotationsTable.id, quoteId));
  await sync().expect(200);
  assert.equal((await getQuote()).status, "draft");
  assert.equal((await getQuote()).approved_at, null);
  assert.equal((await getQuote()).subtotal, "381.00");
  const notes = await db.select().from(jobNotesTable).where(eq(jobNotesTable.job_id, job.id));
  assert.ok(notes.some(note => note.type === "quotation_revision" && note.note.includes("66.11") && note.note.includes("67.00")));
  await db.update(quotationsTable).set({ status: "approved", approved_at: new Date() }).where(eq(quotationsTable.id, quoteId));
  await sync().expect(200);
  assert.equal((await getQuote()).status, "approved", "Identical sync must not revoke approval.");

  // A selected catalog item retains its identity and a manual override, even after catalog changes.
  await db.update(jobPartsTable).set({ catalog_item_id: catalog[0].id, unit_price: "72.00", line_total: "72.00" })
    .where(and(eq(jobPartsTable.job_id, job.id), eq(jobPartsTable.description, "Air Filter")));
  await sync().expect(200);
  assert.equal((await getAir()).catalog_item_id, catalog[0].id);
  assert.equal((await getAir()).unit_price, "72.00");
  assert.equal((await getQuote()).subtotal, "386.00");
  assert.equal((await db.select().from(jobPartsTable).where(and(
    eq(jobPartsTable.job_id, job.id), eq(jobPartsTable.description, "Air Filter"),
  )))[0].unit_price, "72.00");
  console.log("PASS quotation pricing: creation, reuse, sync, duplicate catalog safety, manual prices and approval history");
} finally {
  await db.delete(tenantsTable).where(eq(tenantsTable.id, tenantId));
  await pool.end();
}
