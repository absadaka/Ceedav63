import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import {
  db, pool, tenantsTable, usersTable, jobsTable, quotationsTable, invoicesTable,
  invoiceLineItemsTable, paymentsTable, bookingsTable, jobPartsTable, jobNotesTable,
} from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import router from "../routes/index.js";
import { generateQuoteActionToken } from "../services/email.js";

assert.equal(databaseConnectionConfig().environment, "development", "Development fixtures only");
const tenantId = randomUUID(), foreignTenant = randomUUID(), slug = `express-history-${tenantId}`;
try {
  await db.insert(tenantsTable).values([
    { id: tenantId, name: "History fixture", slug, plan: "professional", status: "active" },
    { id: foreignTenant, name: "Other fixture", slug: `other-${slug}`, plan: "professional", status: "active" },
  ]);
  const [owner, tech, otherTech, foreignOwner] = await db.insert(usersTable).values([
    { tenant_id: tenantId, name: "Owner", role: "owner" as const, email: `${randomUUID()}@example.invalid` },
    { tenant_id: tenantId, name: "Technician", role: "technician" as const, email: `${randomUUID()}@example.invalid` },
    { tenant_id: tenantId, name: "Other technician", role: "technician" as const, email: `${randomUUID()}@example.invalid` },
    { tenant_id: foreignTenant, name: "Foreign owner", role: "owner" as const, email: `${randomUUID()}@example.invalid` },
  ]).returning();
  const [quote] = await db.insert(quotationsTable).values({ tenant_id: tenantId, seq: 1, ref: "QT-HISTORY", status: "sent", sent_at: new Date(), total: "105" }).returning();
  const [booking] = await db.insert(bookingsTable).values({ tenant_id: tenantId, seq: 1, ref: "BK-HISTORY", booking_type: "quick_repair", status: "checked_in", scheduled_at: new Date() }).returning();
  const [legacy, delivered] = await db.insert(jobsTable).values([
    { tenant_id: tenantId, seq: 1, ref: "QR-HISTORY", type: "quick_repair", status: "in_progress" as const, quotation_id: quote.id, technician_id: tech.id, booking_id: booking.id },
    { tenant_id: tenantId, seq: 2, ref: "QR-OLD-DELIVERED", type: "quick_repair", status: "delivered" as const, created_at: new Date("2020-01-01") },
  ]).returning();
  const [part] = await db.insert(jobPartsTable).values({ tenant_id: tenantId, job_id: legacy.id, description: "Saved service", qty: "1", unit_price: "100", line_total: "100" }).returning();
  const [note] = await db.insert(jobNotesTable).values({ tenant_id: tenantId, job_id: legacy.id, type: "report", note: "Original saved report.", created_by: tech.id }).returning();
  const [invoice] = await db.insert(invoicesTable).values({ tenant_id: tenantId, seq: 1, ref: "INV-HISTORY", job_id: legacy.id, quotation_id: quote.id, status: "sent", subtotal: "100", tax_amount: "5", total: "105", paid_amount: "5" }).returning();
  const [line] = await db.insert(invoiceLineItemsTable).values({ invoice_id: invoice.id, description: "Saved service", qty: "1", unit_price: "100", line_total: "100" }).returning();
  const [payment] = await db.insert(paymentsTable).values({ tenant_id: tenantId, invoice_id: invoice.id, method: "cash", amount: "5", paid_at: new Date() }).returning();
  const reportBody = { tasks: [], parts: [], inspections: [], findings: [], photos: [], comments: "Original structured report." };
  const { rows: [report] } = await pool.query(
    "INSERT INTO job_reports(tenant_id,job_id,technician_id,context,body,status) VALUES($1,$2,$3,$4,$5,'draft') RETURNING *",
    [tenantId, legacy.id, tech.id, JSON.stringify({ job_ref: legacy.ref }), JSON.stringify(reportBody)],
  );
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => {
    const actor = req.get("x-fixture-role") === "technician" ? tech : req.get("x-fixture-role") === "other-tech" ? otherTech : req.get("x-fixture-role") === "foreign" ? foreignOwner : owner;
    req.user = { ...actor, tenantId: actor.tenant_id };
    req.tenant = { id: actor.tenant_id, slug: actor.tenant_id === foreignTenant ? `other-${slug}` : slug };
    req.log = { error() {}, warn() {}, info() {} }; next();
  });
  app.use(router);
  const call = (method: "get" | "post" | "put" | "patch" | "delete", path: string, role = "owner") =>
    request(app)[method](`${path}${path.includes("?") ? "&" : "?"}tenant=${role === "foreign" ? `other-${slug}` : slug}`).set("x-fixture-role", role);
  const archive = await call("get", "/jobs?type=quick_repair&view=archive&limit=1&page=2").expect(200);
  assert.equal(archive.body.total, 2); assert.equal(archive.body.data.length, 1);
  const detail = (await call("get", `/jobs/${legacy.id}`).expect(200)).body;
  assert.equal(detail.job.status, "in_progress"); assert.equal(detail.invoices[0].id, invoice.id);
  assert.equal(detail.parts[0].id, part.id); assert.equal(detail.reportNotes[0].note, note.note);
  assert.equal((await call("get", `/jobs/${delivered.id}`).expect(200)).body.job.status, "delivered");
  const mutations: ["post" | "put" | "patch" | "delete", string][] = [
    ["put", `/jobs/${legacy.id}`], ["delete", `/jobs/${legacy.id}`], ["post", `/jobs/${legacy.id}/status`],
    ["post", `/jobs/${legacy.id}/notes`], ["delete", `/jobs/${legacy.id}/notes/${note.id}`],
    ["post", `/jobs/${legacy.id}/parts`], ["patch", `/jobs/${legacy.id}/parts/${part.id}`], ["delete", `/jobs/${legacy.id}/parts/${part.id}`],
    ["post", `/jobs/${legacy.id}/assign`], ["delete", `/jobs/${legacy.id}/assign/${randomUUID()}`],
    ["post", `/jobs/${legacy.id}/time`], ["post", `/jobs/${legacy.id}/photos`], ["delete", `/jobs/${legacy.id}/photos/${randomUUID()}`],
    ["post", `/jobs/${legacy.id}/check-in`], ["post", `/jobs/${legacy.id}/check-in/uploads`],
    ["post", `/jobs/${legacy.id}/inspection/start`], ["post", `/jobs/${legacy.id}/inspection/submit`],
    ["post", `/job-reports/job/${legacy.id}`], ["put", `/job-reports/${report.id}`], ["post", `/job-reports/${report.id}/action`],
    ["post", `/job-reports/${report.id}/upload`], ["post", `/job-reports/${report.id}/share`],
    ["post", `/job-reports/${report.id}/assets/${randomUUID()}/confirm`],
    ["post", `/invoices/from-job/${legacy.id}`], ["put", `/invoices/${invoice.id}`],
    ["post", `/invoices/${invoice.id}/sync`], ["post", `/invoices/${invoice.id}/void`], ["post", `/invoices/${invoice.id}/send`],
    ["post", `/invoices/${invoice.id}/lines`], ["delete", `/invoices/${invoice.id}/lines/${line.id}`],
    ["post", `/invoices/${invoice.id}/payments`], ["delete", `/invoices/${invoice.id}/payments/${payment.id}`], ["delete", `/invoices/${invoice.id}`],
    ["post", `/quotations/from-job/${legacy.id}`], ["post", `/quotations/sync-from-job/${legacy.id}`],
    ["put", `/quotations/${quote.id}`], ["post", `/quotations/${quote.id}/approve`], ["post", `/quotations/${quote.id}/reject`],
    ["post", `/quotations/${quote.id}/convert`], ["post", `/quotations/${quote.id}/advance`], ["delete", `/quotations/${quote.id}`],
    ["put", `/bookings/${booking.id}`], ["post", `/bookings/${booking.id}/status`],
  ];
  for (const [method, path] of mutations) {
    for (const role of ["owner", "technician"]) {
      const response = await call(method, path, role).send({ status: "completed", confirmed: true, reason: "Try editing history" }).expect(409);
      assert.equal(response.body.code, "express_history_read_only", `${role} ${method} ${path}`);
    }
  }
  const routingVariants: ["put" | "post" | "delete", string][] = [
    ["put", `/Jobs/${legacy.id}`],
    ["put", `/JOBS/${legacy.id.toUpperCase()}`],
    ["put", `/jobs/%${legacy.id.charCodeAt(0).toString(16)}${legacy.id.slice(1)}`],
    ["post", `/Jobs/${legacy.id}/Status`],
    ["put", `/Invoices/${invoice.id}`],
    ["post", `/INVOICES/From-Job/${legacy.id}`],
    ["post", `/Invoices/${invoice.id}/Payments`],
    ["delete", `/Quotations/${quote.id}`],
    ["post", `/QUOTATIONS/Sync-From-Job/${legacy.id}`],
    ["post", `/Job-Reports/Job/${legacy.id}`],
    ["put", `/Job-Reports/${report.id}`],
    ["post", `/JOB-REPORTS/${report.id}/Action`],
    ["post", `/Job-Reports/${report.id}/Assets/${randomUUID()}/Confirm`],
    ["put", `/Bookings/${booking.id}`],
    ["put", `/jobs/${legacy.id.replaceAll("-","")}`],
    ["put", `/JOBS/${legacy.id.replaceAll("-","").toUpperCase()}`],
    ["put", `/jobs/%7B${legacy.id}%7D`],
    ["put", `/jobs/${legacy.id.replaceAll("-","").match(/.{4}/g)!.join("-")}`],
    ["put", `/invoices/${invoice.id.replaceAll("-","")}`],
    ["post", `/invoices/${invoice.id.replaceAll("-","")}/payments`],
    ["post", `/invoices/from-job/${legacy.id.replaceAll("-","")}`],
    ["delete", `/quotations/${quote.id.replaceAll("-","")}`],
    ["post", `/quotations/sync-from-job/${legacy.id.replaceAll("-","")}`],
    ["post", `/job-reports/job/${legacy.id.replaceAll("-","")}`],
    ["put", `/job-reports/${report.id.replaceAll("-","")}`],
    ["post", `/job-reports/%7B${report.id}%7D/action`],
    ["put", `/bookings/${booking.id.replaceAll("-","")}`],
  ];
  for (const [method, path] of routingVariants) {
    const response = await call(method, path).send({ customer_concern: "Case bypass attempt", status: "completed" }).expect(409);
    assert.equal(response.body.code, "express_history_read_only", `${method} ${path}`);
  }
  const [currentJob, sharedQuoteJob] = await db.insert(jobsTable).values([
    {tenant_id:tenantId,seq:3,ref:"JC-CURRENT",type:"service_job",status:"new" as const},
    {tenant_id:tenantId,seq:4,ref:"JC-SHARED-QUOTE",type:"service_job",status:"on_hold" as const,quotation_id:quote.id},
  ]).returning();
  await call("post","/Jobs").send({type:"service_job",quotation_id:quote.id}).expect(409);
  await call("post","/Invoices").send({job_id:currentJob.id,quotation_id:quote.id}).expect(409);
  await call("post",`/Jobs/${sharedQuoteJob.id}/Parts`).send({description:"Attempt to change archived scope",qty:1}).expect(409);
  const linkedIdVariants = [
    quote.id.replaceAll("-",""),
    `{${quote.id}}`,
    quote.id.replaceAll("-","").match(/.{4}/g)!.join("-"),
  ];
  for (const quotation_id of linkedIdVariants) {
    await call("post","/jobs").send({type:"service_job",quotation_id}).expect(409);
    await call("post","/invoices").send({job_id:currentJob.id.replaceAll("-",""),quotation_id}).expect(409);
  }
  await call("post","/invoices").send({job_id:legacy.id.replaceAll("-","")}).expect(409);
  await call("post","/jobs").send({type:"service_job",booking_id:`{${booking.id}}`}).expect(409);
  for (const action of ["approve", "reject"] as const) {
    const token = generateQuoteActionToken(quote.id, action, String(quote.sent_at!.getTime()));
    await call("post", `/quotations/email-action?token=${encodeURIComponent(token)}`).send({}).expect(409);
  }
  for (const role of ["owner", "technician"]) {
    const snapshot = (await call("get", `/job-reports/job/${legacy.id}`, role).expect(200)).body;
    for (const permission of ["can_edit", "can_submit", "can_review", "can_amend", "can_share"]) assert.equal(snapshot[permission], false);
    assert.equal(snapshot.report.body.comments, reportBody.comments);
  }
  const technicianList = (await call("get", "/jobs?view=archive&type=quick_repair", "technician").expect(200)).body;
  assert.deepEqual(technicianList.data.map((row: any) => row.id), [legacy.id]);
  assert.equal((await call("get", "/jobs?view=archive&type=quick_repair", "other-tech").expect(200)).body.total, 0);
  assert.equal((await call("get", `/jobs/${legacy.id}`, "technician").expect(200)).body.read_only, true);
  assert.equal((await call("get", "/jobs?view=active", "technician").expect(200)).body.total, 0);
  await call("get", `/jobs/${legacy.id}`, "other-tech").expect(403);
  await call("put", `/jobs/${legacy.id}`, "foreign").send({ customer_concern: "Foreign edit" }).expect(404);
  const newJob = (await call("post", "/jobs").send({ type: "quick_repair" }).expect(201)).body.job;
  assert.equal(newJob.type, "express_job"); assert.equal(newJob.status, "waiting"); assert.equal(newJob.quotation_id, null);
  assert.equal((await call("post", "/jobs").send({ type: "service_job" }).expect(201)).body.job.status, "new");
  const fresh = (await call("post", "/bookings").send({ booking_type: "quick_repair", scheduled_at: new Date().toISOString() }).expect(201)).body.booking;
  assert.equal(fresh.booking_type, "express_job");
  const checked = (await call("post", `/bookings/${fresh.id}/status`).send({ status: "checked_in" }).expect(200)).body.job;
  assert.equal(checked.type, "express_job"); assert.equal(checked.status, "waiting"); assert.equal(checked.quotation_id, null);
  assert.deepEqual((await db.select().from(jobsTable).where(eq(jobsTable.id, legacy.id)))[0], legacy);
  assert.deepEqual((await db.select().from(invoicesTable).where(eq(invoicesTable.id, invoice.id)))[0], invoice);
  assert.deepEqual((await db.select().from(quotationsTable).where(eq(quotationsTable.id, quote.id)))[0], quote);
  const {rows:[unchangedReport]} = await pool.query("SELECT * FROM job_reports WHERE id=$1",[report.id]);
  assert.deepEqual(unchangedReport, report);
  console.log(`PASS archive pagination and original stages; ${mutations.length * 2 + routingVariants.length + 5 + linkedIdVariants.length * 2} writes blocked including case/encoded/alternate UUIDs and relinking; linked invoices/reports preserved; signed quotation actions blocked; tenant isolation; new Express booking and creation aliases`);
} finally {
  await db.delete(tenantsTable).where(inArray(tenantsTable.id, [tenantId, foreignTenant]));
  await pool.end();
}
