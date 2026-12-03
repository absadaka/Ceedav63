import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, tenantsTable, usersTable, sessionsTable, jobsTable, quotationsTable,
  jobPartsTable, quoteLineItemsTable, jobTimeLogsTable, jobStatusHistoryTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import { tenantMiddleware } from "../middleware/requireTenant.js";
import router from "../routes/index.js";

assert.equal(databaseConnectionConfig().environment, "development");
const tenantId = randomUUID(), slug = `force-start-${tenantId}`;
try {
  await db.insert(tenantsTable).values({ id: tenantId, slug, name: "Force start fixture", plan: "professional", status: "active" });
  const people = await db.insert(usersTable).values((["owner", "admin", "service_advisor", "technician"] as const).map(role => ({
    tenant_id: tenantId, role, name: `Fixture ${role}`, email: `${randomUUID()}@example.invalid`, is_active: true,
  }))).returning();
  const [owner, admin, advisor, tech] = people, tokens = new Map<string, string>();
  for (const person of people) {
    const token = randomUUID(); tokens.set(person.id, token);
    await db.insert(sessionsTable).values({ user_id: person.id, token_hash: createHash("sha256").update(token).digest("hex"), expires_at: new Date(Date.now() + 3600000) });
  }
  const app = express(); app.use(express.json()); app.use(tenantMiddleware); app.use(router);
  const post = (path: string, body: object, actor = owner) =>
    request(app).post(`${path}?tenant=${slug}`).set("x-session-token", tokens.get(actor.id)!).send(body);
  const approvedAt = new Date();
  const [quote] = await db.insert(quotationsTable).values({ tenant_id: tenantId, seq: 1, ref: "QT-FORCE",
    status: "approved", approved_at: approvedAt, total: "50.00" }).returning();
  const [job] = await db.insert(jobsTable).values({ tenant_id: tenantId, seq: 1, ref: "JC-FORCE", type: "service_job",
    status: "qc", quotation_id: quote.id, technician_id: tech.id, bay: "Bay 1" }).returning();
  await db.insert(jobPartsTable).values({ tenant_id: tenantId, job_id: job.id, description: "Fixture labour", qty: "1", unit_price: "50", line_total: "50" });
  await db.insert(quoteLineItemsTable).values({ quotation_id: quote.id, type: "labour", description: "Fixture labour", qty: "1", unit_price: "50", line_total: "50" });
  const path = `/jobs/${job.id}/status`;
  const body = { status: "in_progress", force_start: true, confirmed: true, expected_status: "qc", note: "Technician has begun offline; recording the start." };
  await post(path, body).expect(409); // Must already be handed to the technician.
  await post(`/jobs/${job.id}/dispatch-work`, {}).expect(200);
  await post(path, { ...body, note: "" }).expect(400);
  await post(path, { ...body, note: "   " }).expect(400);
  await post(path, { ...body, confirmed: false }).expect(400);
  await post(path, body, advisor).expect(403);
  const technicianAttempt = await post(path, body, tech);
  assert.ok([400, 403].includes(technicianAttempt.status), "Technicians cannot use the manager override");
  await post(`/jobs/${randomUUID()}/status`, body).expect(404);
  await db.update(quotationsTable).set({ status: "draft", approved_at: null }).where(eq(quotationsTable.id, quote.id));
  await post(path, body).expect(400); // Existing approval gate, not bypassed by force.
  await db.update(quotationsTable).set({ status: "approved", approved_at: approvedAt }).where(eq(quotationsTable.id, quote.id));
  const [extra] = await db.insert(jobPartsTable).values({ tenant_id: tenantId, job_id: job.id, description: "Unapproved extra", qty: "1", unit_price: "0", line_total: "0" }).returning();
  await post(path, body).expect(409);
  await db.delete(jobPartsTable).where(eq(jobPartsTable.id, extra.id));
  assert.equal((await db.select().from(jobTimeLogsTable).where(and(eq(jobTimeLogsTable.job_id, job.id), isNull(jobTimeLogsTable.ended_at)))).length, 0);
  const attempts = await Promise.all([post(path, body, admin), post(path, body, admin)]);
  assert.deepEqual(attempts.map(result => result.status).sort(), [200, 409], "Concurrent forced starts create one transition");
  const [started] = await db.select().from(jobsTable).where(eq(jobsTable.id, job.id));
  assert.equal(started.status, "in_progress"); assert.ok(started.started_at);
  const logs = await db.select().from(jobTimeLogsTable).where(and(eq(jobTimeLogsTable.job_id, job.id), isNull(jobTimeLogsTable.ended_at)));
  assert.equal(logs.length, 1); assert.equal(logs[0].technician_id, tech.id);
  const audit = await db.select().from(jobStatusHistoryTable).where(and(eq(jobStatusHistoryTable.job_id, job.id), eq(jobStatusHistoryTable.to_status, "in_progress")));
  assert.equal(audit.length, 1); assert.equal(audit[0].changed_by, admin.id);
  assert.equal(audit[0].note, `Force Start Work by ${admin.name}: ${body.note}`);
  console.log("PASS Force Start Work: required reason, role and approval gates, named audit, one timer under concurrent starts");
} finally {
  await db.delete(tenantsTable).where(eq(tenantsTable.id, tenantId));
  await pool.end();
}
