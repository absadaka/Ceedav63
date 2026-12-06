import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import {
  db, pool, tenantsTable, usersTable, jobsTable, jobPartsTable, quotationsTable,
  quoteLineItemsTable, jobNotesTable, invoicesTable, invoiceLineItemsTable, jobItemSubmissionsTable,
} from "@workspace/db";
import { developmentConnectionConfig } from "../../../../lib/db/src/connectionConfig";
import router from "../routes/index";

// Never inspect, seed, reset, or migrate production. Only this additive migration
// and fresh fictional tenants are touched, preserving existing development data.
developmentConnectionConfig();
process.env.DEVELOPMENT_OUTBOUND_MESSAGING = "";
await pool.query(await readFile(new URL("../../../../lib/db/migrations/0020_job_item_submissions.sql", import.meta.url), "utf8"));
const tenantIds = [randomUUID(), randomUUID()];
try {
  const fixtures = [];
  for (const id of tenantIds) {
    const slug = `item-retry-${id}`;
    await db.insert(tenantsTable).values({ id, slug, name: "Fictional retry workshop", status: "active", plan: "professional" });
    const [owner] = await db.insert(usersTable).values({
      tenant_id: id, role: "owner", name: "Fixture Owner", email: `${id}@example.invalid`, is_active: true,
    }).returning();
    const [quote] = await db.insert(quotationsTable).values({
      tenant_id: id, seq: 1, ref: "QT-RETRY-FIXTURE", status: "approved", approved_at: new Date(),
    }).returning();
    const [job, otherJob] = await db.insert(jobsTable).values([
      { tenant_id: id, seq: 1, ref: "JC-RETRY-FIXTURE", type: "service_job", status: "waiting" as const, quotation_id: quote.id },
      { tenant_id: id, seq: 2, ref: "JC-OTHER-FIXTURE", type: "service_job", status: "waiting" as const },
    ]).returning();
    const [invoice] = await db.insert(invoicesTable).values({
      tenant_id: id, seq: 1, ref: "INV-RETRY-FIXTURE", job_id: job.id, quotation_id: quote.id, status: "draft",
    }).returning();
    const makeApp = () => {
      const app = express(); app.use(express.json());
      app.use((req: any, res, next) => {
        req.user = { id: owner.id, role: "owner", name: owner.name, tenantId: id };
        req.tenant = { id, slug }; req.log = { error() {}, warn() {}, info() {} };
        // Drop the actual successful response after commit, not before the write.
        if (req.get("x-drop-response")) res.json = (() => { res.socket?.destroy(); return res; }) as any;
        next();
      });
      app.use(router);
      return app;
    };
    const apps = [makeApp(), makeApp()];
    const post = (key?: string, body = payload, app = 0, jobId = job.id) => {
      const call = request(apps[app]).post(`/jobs/${jobId}/parts?tenant=${slug}`);
      if (key !== undefined) call.set("Idempotency-Key", key);
      return call.send(body);
    };
    const payload = { description: "Fictional brake service", qty: "2", unit_price: "35" };
    const state = async () => {
      const parts = await db.select().from(jobPartsTable).where(eq(jobPartsTable.job_id, job.id));
      const lines = await db.select().from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quotation_id, quote.id));
      const notes = await db.select().from(jobNotesTable).where(and(eq(jobNotesTable.job_id, job.id), eq(jobNotesTable.type, "quotation_revision")));
      const invoiceLines = await db.select().from(invoiceLineItemsTable).where(eq(invoiceLineItemsTable.invoice_id, invoice.id));
      const [q] = await db.select().from(quotationsTable).where(eq(quotationsTable.id, quote.id));
      const [inv] = await db.select().from(invoicesTable).where(eq(invoicesTable.id, invoice.id));
      return { parts, lines, notes, invoiceLines, q, inv };
    };
    fixtures.push({ id, job, otherJob, quote, invoice, post, state, payload });
  }
  const f = fixtures[0], sharedKey = randomUUID();
  // The socket really disconnects after the database transaction completed.
  await assert.rejects(f.post(sharedKey).set("x-drop-response", "yes"), /socket hang up|aborted|reset/i);
  let saved = await f.state();
  assert.equal(saved.parts.length, 1);
  const recovered = await f.post(sharedKey).expect(201);
  assert.equal(recovered.body.part.id, saved.parts[0].id);
  assert.equal(saved.q.status, "draft");
  assert.equal(saved.q.approved_at, null);
  assert.equal(saved.notes.length, 1);
  const revision = JSON.parse(saved.notes[0].note);
  assert.equal(revision.wasApproved, true);
  assert.equal(revision.previousQuotation.lines.length, 0);
  assert.match(revision.changes[0], /Added: Fictional brake service/);
  assert.equal(saved.lines.length, 1);
  assert.equal(saved.invoiceLines.length, 1);
  assert.equal(Number(saved.inv.subtotal), 70);
  assert.equal(Number(saved.q.subtotal), 70);
  assert.deepEqual(await f.state(), saved, "Replay must not touch timestamps, revisions, or invoice lines");

  // Independent HTTP requests/apps race, backed by independent pool transactions.
  const concurrentKey = randomUUID();
  const responses = await Promise.all(Array.from({ length: 5 }, (_, i) => f.post(concurrentKey, f.payload, i % 2).expect(201)));
  for (const response of responses) assert.deepEqual(response.body, responses[0].body);
  saved = await f.state();
  assert.equal(saved.parts.length, 2);
  assert.equal(saved.lines.length, 2);
  assert.equal(saved.notes.length, 2);
  assert.equal(saved.invoiceLines.length, 2);
  assert.equal(Number(saved.inv.subtotal), 140);
  assert.equal(Number(saved.q.subtotal), 140);

  await f.post(sharedKey, { ...f.payload, description: "Conflicting body" }).expect(409);
  await f.post(sharedKey, f.payload, 0, f.otherJob.id).expect(409);
  assert.deepEqual(await f.state(), saved);
  await f.post("too-short").expect(400);
  await f.post("x".repeat(129)).expect(400);
  await f.post(randomUUID(), { ...f.payload, qty: "0" }).expect(400);

  // A failed catalog validation must leave no receipt or partial quote edits.
  const failedKey = randomUUID();
  await f.post(failedKey, { ...f.payload, catalog_item_id: randomUUID() } as any).expect(400);
  assert.equal((await db.select().from(jobItemSubmissionsTable).where(and(
    eq(jobItemSubmissionsTable.tenant_id, f.id), eq(jobItemSubmissionsTable.key, failedKey),
  ))).length, 0);
  assert.deepEqual(await f.state(), saved);
  await f.post(failedKey).expect(201);

  // Inject a failure only for this fictional invoice, after job/quote inserts
  // have run. No customer invoice can match this randomly generated UUID.
  const trigger = `retry_fixture_${randomUUID().replaceAll("-", "")}`;
  const failureKey = randomUUID();
  const beforeFailure = await f.state();
  try {
    await pool.query(`CREATE FUNCTION public.${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.invoice_id = '${f.invoice.id}'::uuid THEN
          RAISE EXCEPTION 'Synthetic invoice sync failure';
        END IF;
        RETURN NEW;
      END $$`);
    await pool.query(`CREATE TRIGGER ${trigger} BEFORE INSERT ON public.invoice_line_items
      FOR EACH ROW EXECUTE FUNCTION public.${trigger}()`);
    await f.post(failureKey).expect(500);
    assert.deepEqual(await f.state(), beforeFailure, "Invoice failure rolls back item, quote, audit, and invoice replacement");
    assert.equal((await db.select().from(jobItemSubmissionsTable).where(and(
      eq(jobItemSubmissionsTable.tenant_id, f.id), eq(jobItemSubmissionsTable.key, failureKey),
    ))).length, 0);
  } finally {
    await pool.query(`DROP TRIGGER IF EXISTS ${trigger} ON public.invoice_line_items`);
    await pool.query(`DROP FUNCTION IF EXISTS public.${trigger}()`);
  }
  await f.post(failureKey).expect(201);

  // Approval granted again later must survive a replay of an old addition.
  await db.update(quotationsTable).set({ status: "approved", approved_at: new Date() }).where(eq(quotationsTable.id, f.quote.id));
  const approved = await f.state();
  await f.post(sharedKey).expect(201);
  assert.deepEqual(await f.state(), approved);

  // Same key is independent across workshops; no receipt can leak across tenants.
  const other = await fixtures[1].post(sharedKey).expect(201);
  assert.notEqual(other.body.part.id, recovered.body.part.id);
  assert.equal(other.body.part.tenant_id, fixtures[1].id);

  // Jobs without a linked quotation follow the same receipt/locking behavior.
  const standaloneKey = randomUUID();
  const standalone = await f.post(standaloneKey, f.payload, 0, f.otherJob.id).expect(201);
  assert.deepEqual((await f.post(standaloneKey, f.payload, 1, f.otherJob.id).expect(201)).body, standalone.body);
  assert.equal((await db.select().from(jobPartsTable).where(eq(jobPartsTable.job_id, f.otherJob.id))).length, 1);

  // Receipts survive deletion: an old retry must not recreate a removed item.
  await db.delete(jobPartsTable).where(eq(jobPartsTable.id, recovered.body.part.id));
  const afterDeletion = await f.state();
  assert.deepEqual((await f.post(sharedKey).expect(201)).body, recovered.body);
  assert.deepEqual(await f.state(), afterDeletion);

  // Omitting keys preserves intentional legacy repeated additions.
  const legacy1 = await fixtures[1].post().expect(201), legacy2 = await fixtures[1].post().expect(201);
  assert.notEqual(legacy1.body.part.id, legacy2.body.part.id);
  console.info("PASS lost response, concurrent independent retries, tenant isolation, mismatches, rollback, fresh keys, legacy clients, deletion replay, approval audit and atomic invoice sync.");
} finally {
  for (const id of tenantIds) await db.delete(tenantsTable).where(eq(tenantsTable.id, id));
  await pool.end();
}
