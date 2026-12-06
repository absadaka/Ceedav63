import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { db, pool, tenantsTable, usersTable, jobsTable, jobAssignmentsTable, quotationsTable, jobStatusHistoryTable, jobNotesTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import router from "../routes/technician.js";
import { workDispatchNote } from "./workDispatch.js";

assert.equal(databaseConnectionConfig().environment, "development", "Synthetic fixtures must never use production.");
const tenantId = randomUUID(), otherTenant = randomUUID();
try {
  await db.insert(tenantsTable).values([tenantId, otherTenant].map(id => ({ id, name: "Synthetic technician alerts", slug: `alerts-${id}` })));
  const [tech, colleague, foreignTech] = await db.insert(usersTable).values([
    { tenant_id: tenantId, role: "technician" as const, name: "Alert fixture", email: `${randomUUID()}@example.invalid` },
    { tenant_id: tenantId, role: "technician" as const, name: "Other fixture", email: `${randomUUID()}@example.invalid` },
    { tenant_id: otherTenant, role: "technician" as const, name: "Foreign fixture", email: `${randomUUID()}@example.invalid` },
  ]).returning();
  const [quote] = await db.insert(quotationsTable).values({
    tenant_id: tenantId, seq: 1, ref: "QT-alert", status: "approved", approved_at: new Date("2026-01-01"),
  }).returning();
  const [inspection, approved, hidden, foreign] = await db.insert(jobsTable).values([
    { tenant_id: tenantId, seq: 1, ref: "JC-inspect", type: "service_job", status: "on_hold", technician_id: tech.id },
    { tenant_id: tenantId, seq: 2, ref: "JC-approved", type: "service_job", status: "qc", technician_id: tech.id, quotation_id: quote.id, bay: "1" },
    { tenant_id: tenantId, seq: 3, ref: "JC-private", type: "service_job", status: "on_hold", technician_id: colleague.id },
    { tenant_id: otherTenant, seq: 1, ref: "JC-foreign", type: "service_job", status: "on_hold", technician_id: foreignTech.id },
  ] as any).returning();
  await db.insert(jobAssignmentsTable).values([inspection, approved, hidden, foreign].map(job => ({
    tenant_id: job.tenant_id, job_id: job.id, technician_id: job.technician_id!,
  })));
  const [dispatch] = await db.insert(jobStatusHistoryTable).values({
    tenant_id: tenantId, job_id: approved.id, from_status: "qc", to_status: "qc", changed_by: tech.id, note: workDispatchNote(quote),
  }).returning();
  let actor = tech;
  const app = express();
  app.use(express.json(), (req: any, _res, next) => { req.user = { ...actor, tenantId: actor.tenant_id }; next(); }, router);
  let response = (await request(app).get("/technician-alerts").expect(200)).body;
  assert.equal(response.unread, 3);
  assert.deepEqual(new Set(response.alerts.map((a: any) => a.jobId)), new Set([inspection.id, approved.id]));
  assert.equal(response.alerts.filter((a: any) => a.kind === "approved").length, 1);
  assert.ok(!/unit_price|line_total|client_email|phone|quotation_id/.test(JSON.stringify(response)));
  const alert = response.alerts.find((a: any) => a.kind === "approved");
  const list = (await request(app).get("/jobs").expect(200)).body;
  assert.equal(list.data.find((j: any) => j.id === approved.id).technician_stage, "approved");
  assert.equal(list.data.find((j: any) => j.id === inspection.id).technician_stage, "on_hold");
  assert.ok(!JSON.stringify(list).includes("quotation_id"));
  await request(app).post("/technician-alerts/read").send({ id: alert.id }).expect(200);
  await request(app).post("/technician-alerts/read").send({ id: alert.id }).expect(200);
  response = (await request(app).get("/technician-alerts").expect(200)).body;
  assert.equal(response.unread, 2);
  assert.equal(response.alerts.find((a: any) => a.id === alert.id).read, true);
  const receipts = await db.select().from(jobNotesTable).where(and(eq(jobNotesTable.job_id, approved.id), eq(jobNotesTable.type, "technician_alert_read")));
  assert.equal(receipts.length, 1, "Read retries must be idempotent");
  actor = colleague;
  await request(app).post("/technician-alerts/read").send({ id: alert.id }).expect(404);
  assert.equal((await request(app).get("/technician-alerts")).body.alerts.length, 1);
  actor = foreignTech;
  await request(app).post("/technician-alerts/read").send({ id: alert.id }).expect(404);
  actor = tech;
  await db.update(quotationsTable).set({ status: "draft", approved_at: null }).where(eq(quotationsTable.id, quote.id));
  response = (await request(app).get("/technician-alerts").expect(200)).body;
  assert.ok(!response.alerts.some((a: any) => a.kind === "approved"));
  await db.update(quotationsTable).set({ status: "approved", approved_at: new Date("2026-02-01") }).where(eq(quotationsTable.id, quote.id));
  assert.ok(!(await request(app).get("/technician-alerts")).body.alerts.some((a: any) => a.kind === "approved"), "Old dispatch cannot authorize revised approval");
  await db.insert(jobStatusHistoryTable).values({
    tenant_id: tenantId, job_id: approved.id, from_status: "qc", to_status: "qc",
    note: workDispatchNote({ ...quote, approved_at: new Date("2026-02-01") }),
  });
  response = (await request(app).get("/technician-alerts")).body;
  assert.ok(response.alerts.some((a: any) => a.kind === "approved" && !a.read && a.id !== alert.id));
  await db.update(jobsTable).set({ status: "in_progress" }).where(eq(jobsTable.id, approved.id));
  assert.equal((await request(app).get("/jobs")).body.data.find((j: any) => j.id === approved.id).technician_stage, "in_progress");
  await db.update(jobsTable).set({ technician_id: colleague.id }).where(eq(jobsTable.id, inspection.id));
  await db.update(jobAssignmentsTable).set({ released_at: new Date() }).where(eq(jobAssignmentsTable.job_id, inspection.id));
  assert.ok(!(await request(app).get("/technician-alerts")).body.alerts.some((a: any) => a.jobId === inspection.id));
  console.log("Technician alerts passed: private assignments, approved column, persistent/idempotent reads, re-approval, reassignment and start.");
} finally {
  await db.delete(tenantsTable).where(eq(tenantsTable.id, tenantId));
  await db.delete(tenantsTable).where(eq(tenantsTable.id, otherTenant));
  await pool.end();
}
