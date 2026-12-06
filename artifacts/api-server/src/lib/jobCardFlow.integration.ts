import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, tenantsTable, usersTable, clientsTable, vehiclesTable, bookingsTable, jobsTable, jobPartsTable,
  catalogItemsTable, sessionsTable, quotationsTable, quoteLineItemsTable, jobTimeLogsTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import { tenantMiddleware } from "../middleware/requireTenant.js";
import router from "../routes/index.js";
import { needsVehicleIntake } from "../../../web-app/src/lib/bookingCheckIn.js";

assert.equal(databaseConnectionConfig().environment, "development", "Never run this fixture against production.");
process.env.DEVELOPMENT_OUTBOUND_MESSAGING = "";
const tenantId = randomUUID(), slug = `job-card-flow-${tenantId}`;
try {
  await db.insert(tenantsTable).values({ id: tenantId, slug, name: "Job Card flow fixture", plan: "professional", status: "active" });
  const [owner, tech] = await db.insert(usersTable).values(["owner", "technician"].map(role => ({
    tenant_id: tenantId, role: role as any, name: `Fixture ${role}`, email: `${randomUUID()}@example.invalid`, is_active: true,
  }))).returning();
  const tokens = new Map<string, string>();
  for (const person of [owner, tech]) {
    const token = randomUUID(); tokens.set(person.id, token);
    await db.insert(sessionsTable).values({ user_id: person.id, token_hash: createHash("sha256").update(token).digest("hex"), expires_at: new Date(Date.now() + 3600000) });
  }
  const [customer] = await db.insert(clientsTable).values({ tenant_id: tenantId, name: "Fixture customer", email: "never-send@example.invalid" }).returning();
  const [vehicle] = await db.insert(vehiclesTable).values({ tenant_id: tenantId, client_id: customer.id, make: "Toyota", model: "Camry", plate: "JC-FLOW", vin: "JC-FLOW-VIN" }).returning();
  const [pads, labour] = await db.insert(catalogItemsTable).values([
    { tenant_id: tenantId, type: "part", sku: "BP-100", name: "Front brake pads", unit_price: "120.00" },
    { tenant_id: tenantId, type: "labour", name: "Brake service labour", unit_price: "80.00" },
  ]).returning();
  const app = express(); app.use(express.json({ limit: "2mb" })); app.use(tenantMiddleware); app.use(router);
  const call = (method: "get" | "post" | "put" | "patch", path: string, person = owner) =>
    request(app)[method](`${path}${path.includes("?") ? "&" : "?"}tenant=${slug}`).set("x-session-token", tokens.get(person.id)!);

  // 1. Booking confirmation creates a New Job Card; vehicle intake is performed from that card.
  const [booking] = await db.insert(bookingsTable).values({ tenant_id: tenantId, ref: "BK-flow", seq: 1, client_id: customer.id, vehicle_id: vehicle.id, scheduled_at: new Date(), booking_type: "service_job" }).returning();
  const checkedIn = await call("post", `/bookings/${booking.id}/status`).send({ status: "confirmed" }).expect(200);
  assert.equal(checkedIn.body.job.type, "service_job");
  assert.equal(needsVehicleIntake(checkedIn.body.job), true, "Vehicle Check-In opens straight after booking check-in");
  assert.equal(needsVehicleIntake({ type: "express_job", status: "waiting" }), false, "Express flow unchanged");
  const jobId = checkedIn.body.job.id;
  await db.update(jobsTable).set({ status: "waiting", client_id: customer.id, vehicle_id: vehicle.id }).where(eq(jobsTable.id, jobId));

  // 2. Send to Technician needs both a technician and a bay.
  const blocked = await call("post", `/jobs/${jobId}/status`).send({ status: "on_hold" }).expect(409);
  assert.equal(blocked.body.error, "Assign a technician and bay first.");
  await db.update(jobsTable).set({ bay: "Bay 2" }).where(eq(jobsTable.id, jobId));
  assert.equal((await call("post", `/jobs/${jobId}/status`).send({ status: "on_hold" }).expect(409)).body.error, "Assign a technician and bay first.");
  await db.update(jobsTable).set({ bay: null, technician_id: tech.id }).where(eq(jobsTable.id, jobId));
  await call("post", `/jobs/${jobId}/status`).send({ status: "on_hold" }).expect(409);
  await call("post", `/jobs/${jobId}/inspection/start`, tech).send({ expected_status: "waiting" }).expect(409);
  await db.update(jobsTable).set({ bay: "Bay 2" }).where(eq(jobsTable.id, jobId));
  await call("post", `/jobs/${jobId}/status`).send({ status: "on_hold" }).expect(200);

  // 3. Technician inspection submit creates the draft quotation with catalogue prices.
  await call("post", `/jobs/${jobId}/inspection/start`, tech).send({ expected_status: "on_hold" }).expect(201);
  await call("post", `/jobs/${jobId}/parts`, tech).send({ description: "Front brake pads", qty: 2, catalog_item_id: pads.id }).expect(201);
  await call("post", `/jobs/${jobId}/parts`, tech).send({ description: "Brake service labour", qty: 1.5 }).expect(201);
  await call("post", `/jobs/${jobId}/inspection/submit`, tech).send({ findings: "Pads worn", estimated_hours: 2, expected_status: "on_hold" }).expect(200);
  const [afterSubmit] = await db.select().from(jobsTable).where(eq(jobsTable.id, jobId));
  assert.equal(afterSubmit.status, "qc"); assert.ok(afterSubmit.quotation_id, "Draft quotation linked");
  const [quote] = await db.select().from(quotationsTable).where(eq(quotationsTable.id, afterSubmit.quotation_id!));
  assert.equal(quote.status, "draft");
  let lines = await db.select().from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quotation_id, quote.id));
  const byName = Object.fromEntries(lines.map(line => [line.description, line]));
  assert.equal(lines.length, 2);
  assert.deepEqual([Number(byName["Front brake pads"].qty), byName["Front brake pads"].unit_price, byName["Front brake pads"].line_total, byName["Front brake pads"].catalog_item_id], [2, "120.00", "240.00", pads.id]);
  assert.deepEqual([Number(byName["Brake service labour"].qty), byName["Brake service labour"].unit_price, byName["Brake service labour"].line_total, byName["Brake service labour"].catalog_item_id], [1.5, "80.00", "120.00", labour.id]);
  assert.equal(Number(quote.subtotal), 360);

  // Move to Estimation on an existing quotation adds only new items and never duplicates.
  const reused = await call("post", `/quotations/from-job/${jobId}`).send({}).expect(200);
  assert.equal(reused.body.reused, true); assert.equal(reused.body.added, 0);
  await db.insert(jobPartsTable).values({ tenant_id: tenantId, job_id: jobId, description: "Brake fluid", qty: "1", unit_price: "35.00", line_total: "35.00" });
  const added = await call("post", `/quotations/from-job/${jobId}`).send({}).expect(200);
  assert.equal(added.body.added, 1);
  await call("post", `/quotations/from-job/${jobId}`).send({}).expect(200);
  lines = await db.select().from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quotation_id, quote.id));
  assert.equal(lines.length, 3, "No duplicate quotation lines");
  assert.equal(lines.find(line => line.description === "Brake fluid")?.unit_price, "35.00");

  // Manager Move to Estimation returns the committed quote in the same response.
  const [managerJob] = await db.insert(jobsTable).values({
    tenant_id: tenantId, ref: "JC-manager-estimation", seq: 2, type: "service_job", status: "on_hold",
    client_id: customer.id, vehicle_id: vehicle.id, technician_id: tech.id, bay: "Bay 2",
  }).returning();
  await db.insert(jobPartsTable).values({
    tenant_id: tenantId, job_id: managerJob.id, description: pads.name,
    catalog_item_id: pads.id, qty: "2", unit_price: "0.00", line_total: "0.00",
  });
  await call("post", `/jobs/${managerJob.id}/status`)
    .send({ status: "qc", expected_status: "waiting" }).expect(409);
  assert.equal((await db.select().from(jobsTable).where(eq(jobsTable.id, managerJob.id)))[0].quotation_id, null,
    "A stale/failed stage change must not create a quotation");
  await call("post", `/jobs/${managerJob.id}/inspection/override`)
    .send({ confirmed: true, reason: "Manager completing inspection while technician is unavailable" }).expect(200);
  const estimation = await call("post", `/jobs/${managerJob.id}/status`)
    .send({ status: "qc", expected_status: "on_hold" }).expect(200);
  assert.equal(estimation.body.job.status, "qc");
  assert.ok(estimation.body.quotation?.id, "Quotation is ready before the stage response");
  assert.equal(estimation.body.job.quotation_id, estimation.body.quotation.id);
  assert.equal(estimation.body.quotation.status, "draft");
  const managerLines = await db.select().from(quoteLineItemsTable)
    .where(eq(quoteLineItemsTable.quotation_id, estimation.body.quotation.id));
  assert.equal(managerLines.length, 1);
  assert.equal(managerLines[0].unit_price, "120.00");
  const managerReuse = await call("post", `/quotations/from-job/${managerJob.id}`).send({}).expect(200);
  assert.equal(managerReuse.body.quotation.id, estimation.body.quotation.id);
  assert.equal(managerReuse.body.added, 0);

  // 4. Approval alone does not start work: the manager sends it, then the technician starts.
  await call("post", `/jobs/${jobId}/dispatch-work`).expect(409);
  await call("post", `/jobs/${randomUUID()}/dispatch-work`).expect(404);
  await db.update(quotationsTable).set({ status: "approved", approved_at: new Date() }).where(eq(quotationsTable.id, quote.id));
  const techDispatch = await call("post", `/jobs/${jobId}/dispatch-work`, tech);
  assert.ok([403, 404].includes(techDispatch.status), "Technicians cannot authorize their own dispatch");
  await db.update(jobsTable).set({ bay: null }).where(eq(jobsTable.id, jobId));
  await call("post", `/jobs/${jobId}/dispatch-work`).expect(409);
  await db.update(jobsTable).set({ bay: "Bay 1" }).where(eq(jobsTable.id, jobId));
  await call("post", `/jobs/${jobId}/status`, tech).send({ status: "in_progress", expected_status: "qc" }).expect(409);
  const firstDispatch = await call("post", `/jobs/${jobId}/dispatch-work`).expect(200);
  const repeatDispatch = await call("post", `/jobs/${jobId}/dispatch-work`).expect(200);
  assert.equal(firstDispatch.body.workDispatch.sent_at, repeatDispatch.body.workDispatch.sent_at, "Retry reuses the handoff");
  // A fresh approval invalidates an older handoff, even if the quotation reference is unchanged.
  await db.update(quotationsTable).set({ approved_at: new Date(Date.now() + 1000) }).where(eq(quotationsTable.id, quote.id));
  assert.equal((await call("get", `/jobs/${jobId}`).expect(200)).body.workDispatch, null);
  await call("post", `/jobs/${jobId}/status`, tech).send({ status: "in_progress", expected_status: "qc" }).expect(409);
  await call("post", `/jobs/${jobId}/dispatch-work`).expect(200);
  const beforeStart = await call("get", `/jobs/${jobId}`).expect(200);
  assert.equal(beforeStart.body.job.status, "qc", "Sending work does not start it");
  assert.ok(beforeStart.body.workDispatch);
  assert.equal(beforeStart.body.timeLogs.filter((log:any) => !log.ended_at).length, 0, "No premature work timer");
  const techReady = await call("get", `/jobs/${jobId}`, tech).expect(200);
  assert.equal(techReady.body.can_start, true);
  await call("post", `/jobs/${jobId}/status`, tech).send({ status: "in_progress", expected_status: "qc" }).expect(200);
  const [working] = await db.select().from(jobsTable).where(eq(jobsTable.id, jobId));
  assert.equal(working.status, "in_progress");
  const openLogs = await db.select().from(jobTimeLogsTable).where(and(eq(jobTimeLogsTable.job_id, jobId), isNull(jobTimeLogsTable.ended_at)));
  assert.equal(openLogs.length, 1, "Work timer running");
  assert.equal(openLogs[0].technician_id, tech.id, "The technician started the timer");
  const liveAdmin = await call("get", `/jobs/${jobId}`).expect(200);
  assert.equal(liveAdmin.body.job.status, "in_progress");
  assert.ok(liveAdmin.body.timeLogs.some((log:any) => !log.ended_at), "Admin sees technician's running work timer");

  // 5/6. Work Done: draft invoice is allowed, but sending requires report approval.
  await db.update(jobsTable).set({ status: "completed" }).where(eq(jobsTable.id, jobId));
  const report = (await call("post", `/job-reports/job/${jobId}`, tech).send({}).expect(201)).body.report;
  assert.notEqual(report.status, "approved");
  const invoice = await call("post", `/invoices/from-job/${jobId}`).send({}).expect(201);
  const sent = await call("post", `/invoices/${invoice.body.invoice.id}/send`).send({ channels: ["email"] });
  assert.equal(sent.status, 409);
  assert.equal(sent.body.code, "report_approval_required");
  const share = await call("post", `/job-reports/${report.id}/share`).send({ revision: report.revision, channels: ["email"] }).expect(409);
  assert.equal(share.body.error, "Report must be approved before sharing.");
  console.log("PASS Job Card flow: booking intake, technician+bay gate, atomic Estimation quotation without duplicates, Start the Work timer, invoice and report sharing approval gates");
} finally {
  await pool.query("DELETE FROM job_reports WHERE tenant_id=$1", [tenantId]).catch(() => {});
  await db.delete(tenantsTable).where(eq(tenantsTable.id, tenantId));
  await pool.end();
}
