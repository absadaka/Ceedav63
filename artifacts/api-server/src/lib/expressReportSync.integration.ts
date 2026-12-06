import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db, pool, tenantsTable, usersTable, jobsTable, jobNotesTable, catalogItemsTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import router from "../routes/index.js";

assert.equal(databaseConnectionConfig().environment, "development");
process.env.DEVELOPMENT_OUTBOUND_MESSAGING = "";
const tenantId = randomUUID(), slug = `express-report-sync-${tenantId}`;
try {
  await db.insert(tenantsTable).values({ id: tenantId, slug, name: "Express report sync fixture", plan: "professional", status: "active" });
  const [owner, tech] = await db.insert(usersTable).values(["owner", "technician"].map(role => ({
    tenant_id: tenantId, role: role as any, name: `Fixture ${role}`, email: `${randomUUID()}@example.invalid`, is_active: true,
  }))).returning();
  const [service, material] = await db.insert(catalogItemsTable).values([
    { tenant_id: tenantId, type: "labour" as const, name: "Additional service", unit_price: "50" },
    { tenant_id: tenantId, type: "part" as const, name: "Additional filter", unit_price: "10" },
  ]).returning();
  const [job] = await db.insert(jobsTable).values({
    tenant_id: tenantId, seq: 1, ref: "EJ-SYNC-FIXTURE", type: "express_job", status: "on_hold", technician_id: tech.id,
  }).returning();
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => {
    const actor = req.get("x-fixture-role") === "technician" ? tech : owner;
    req.user = { id: actor.id, role: actor.role, name: actor.name, tenantId };
    req.tenant = { id: tenantId, slug }; req.log = { error() {}, warn() {}, info() {} }; next();
  }); app.use(router);
  const call = (method: "get" | "post" | "put", path: string, technician = false) => {
    const req = request(app)[method](`${path}?tenant=${slug}`);
    return technician ? req.set("x-fixture-role", "technician") : req;
  };
  const root = `/job-reports/job/${job.id}`;
  let env = (await call("post", root, true).send({}).expect(201)).body;
  let report = env.report;
  assert.deepEqual(report.body.inspections, []);
  report.body.tasks = [{ id: randomUUID(), description: "Original completed work", status: "completed", reason: "" }];
  report.body.comments = "Keep these final notes";
  report = (await call("put", `/job-reports/${report.id}`, true).send({ revision: report.revision, body: report.body }).expect(200)).body.report;
  const oldRevision = report.revision, oldBody = structuredClone(report.body);
  const add = async (catalog: any) => {
    const result = await call("post", `/jobs/${job.id}/parts`).send({
      description: catalog.name, catalog_item_id: catalog.id, qty: 1, unit_price: catalog.unit_price,
    }).expect(201);
    assert.equal(result.body.part.catalog_item_id, catalog.id);
    return result.body.part;
  };
  const newService = await add(service), newPart = await add(material);
  await call("post", `/jobs/${job.id}/parts`).send({ description: "Invalid catalog", catalog_item_id: randomUUID() }).expect(400);
  // Stale saves cannot drop newly added source items. Reload imports them under a new revision.
  await call("put", `/job-reports/${report.id}`, true).send({ revision: oldRevision, body: oldBody }).expect(409);
  env = (await call("get", root, true).expect(200)).body; report = env.report;
  assert.equal(report.revision, oldRevision + 1);
  assert.equal(report.body.comments, "Keep these final notes");
  assert.equal(report.body.tasks[0].status, "completed");
  assert.equal(report.body.tasks.filter((r: any) => r.source_id === newService.id).length, 1);
  assert.equal(report.body.parts.filter((r: any) => r.source_id === newPart.id).length, 1);
  assert.ok(!report.body.parts.some((r: any) => r.source_id === newService.id));
  assert.ok(!report.body.tasks.some((r: any) => r.source_id === newPart.id));
  const reload = (await call("get", `/job-reports/${report.id}`, true).expect(200)).body.report;
  assert.deepEqual(reload.body, report.body);
  assert.equal(reload.revision, report.revision);
  assert.deepEqual(report.body.visibility, { inspections: false, findings: false, photos: false });
  report.body.tasks = report.body.tasks.map((row: any) => ({ ...row, status: "completed" }));
  report.body.parts = report.body.parts.map((row: any) => ({ ...row, status: "installed" }));
  report = (await call("put", `/job-reports/${report.id}`, true).send({ revision: report.revision, body: report.body }).expect(200)).body.report;
  // This legacy report fixture still needs signed intake before work can complete.
  // Keep the gate covered rather than bypassing it to exercise source synchronization.
  const beforeSubmit = (await call("get", `/job-reports/${report.id}`, true).expect(200)).body.report;
  await call("post", `/job-reports/${report.id}/action`, true)
    .send({ revision: report.revision, action: "submit" })
    .expect(409)
    .expect({ error: "Complete vehicle check-in before completing this Express job." });
  assert.deepEqual((await call("get", `/job-reports/${report.id}`, true).expect(200)).body.report, beforeSubmit,
    "Rejected submission must not change report content, status or revision");
  const [uncompleted] = await db.select().from(jobsTable).where(eq(jobsTable.id, job.id));
  assert.equal(uncompleted.status, "on_hold", "Missing intake must not complete work");
  await db.insert(jobNotesTable).values({
    tenant_id: tenantId, job_id: job.id, type: "check_in", created_by: owner.id,
    note: JSON.stringify({
      version: 1, recordedAt: new Date().toISOString(),
      signature: { mode: "typed", name: "Fictional fixture customer" }, termsAccepted: true,
    }),
  });
  report = (await call("post", `/job-reports/${report.id}/action`, true).send({ revision: report.revision, action: "submit" }).expect(res => {
    assert.equal(res.status, 200, `Report submission response: ${JSON.stringify(res.body)}`);
  })).body.report;
  assert.equal(report.status, "submitted");
  assert.deepEqual(report.body, beforeSubmit.body, "Submission preserves completed work and imported identities");
  const [completed] = await db.select().from(jobsTable).where(eq(jobsTable.id, job.id));
  assert.equal(completed.status, "completed");
  report = (await call("post", `/job-reports/${report.id}/action`).send({ revision: report.revision, action: "approve" }).expect(200)).body.report;
  assert.equal(report.status, "approved");
  const approved = structuredClone(report);
  const later = await add(service);
  env = (await call("get", root).expect(200)).body;
  assert.deepEqual(env.report.body, approved.body, "Approved content is immutable");
  assert.equal(env.report.revision, approved.revision);
  assert.equal(env.report.status, "approved");
  assert.ok(env.defaults.tasks.some((row: any) => row.source_id === later.id));
  report = (await call("post", `/job-reports/${report.id}/action`).send({
    revision: report.revision, action: "amend", reason: "Include new inspection work",
  }).expect(200)).body.report;
  assert.equal(report.version, 2);
  assert.equal(report.status, "draft");
  assert.ok(report.body.tasks.some((row: any) => row.source_id === later.id));
  const { rows: [snapshot] } = await pool.query("SELECT snapshot FROM job_report_history WHERE tenant_id=$1 AND report_id=$2 AND action='approve'", [tenantId, report.id]);
  assert.deepEqual(snapshot.snapshot.body, approved.body, "Amendment must not rewrite the approved snapshot");
  assert.equal(snapshot.snapshot.version, approved.version);
  assert.equal(snapshot.snapshot.status, "approved");
  console.log("PASS Express report sync: imported service/part identities, preserved edits, stale-save rejection, signed check-in gate, completed work, and immutable approval through amendment.");
} finally {
  try {
    await pool.query("DELETE FROM job_reports WHERE tenant_id=$1", [tenantId]);
    await db.delete(tenantsTable).where(eq(tenantsTable.id, tenantId));
    const { rows: [remaining] } = await pool.query(
      `SELECT EXISTS(SELECT 1 FROM tenants WHERE id=$1)
        OR EXISTS(SELECT 1 FROM jobs WHERE tenant_id=$1)
        OR EXISTS(SELECT 1 FROM job_reports WHERE tenant_id=$1)
        OR EXISTS(SELECT 1 FROM job_notes WHERE tenant_id=$1) AS present`, [tenantId]);
    assert.equal(remaining.present, false, "Fictional fixture data must be cleaned up");
  } finally {
    await pool.end();
  }
}
