import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db, pool, tenantsTable, usersTable, jobsTable, jobTimeLogsTable, jobNotesTable, jobStatusHistoryTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import router from "../routes/index.js";

assert.equal(databaseConnectionConfig().environment,"development","Never run this fixture against production.");
const tenantId=randomUUID();
try {
  await db.insert(tenantsTable).values({id:tenantId,name:"Inspection timer test",slug:`insp-test-${tenantId}`});
  const [tech,admin]=await db.insert(usersTable).values(["technician","admin"].map((role:any)=>({tenant_id:tenantId,role,name:`Fixture ${role}`,email:`${randomUUID()}@example.invalid`}))).returning();
  const [job,express_]=await db.insert(jobsTable).values([
    {tenant_id:tenantId,seq:1,ref:"JC-insp",status:"waiting",type:"service_job",technician_id:tech.id,bay:"Bay 1"},
    {tenant_id:tenantId,seq:2,ref:"EX-insp",status:"new",type:"quick_repair",technician_id:tech.id},
  ]).returning();
  const app=express();app.use(express.json());app.use((req:any,_res,next)=>{
    const actor=req.get("x-fixture-role")==="admin"?admin:tech;
    req.user={id:actor.id,role:actor.role,tenantId,name:actor.name};req.tenant={id:tenantId,slug:`insp-test-${tenantId}`};next();
  });app.use(router);

  let view=await request(app).get(`/jobs/${job.id}`).expect(200);
  assert.equal(view.body.inspection_status,"not_started");
  await request(app).post(`/jobs/${express_.id}/inspection/start`).send({}).expect(409);
  await request(app).post(`/jobs/${job.id}/inspection/submit`).send({estimated_hours:1.5,findings:"Too early"}).expect(409);

  await request(app).post(`/jobs/${job.id}/inspection/start`).send({expected_status:"waiting"}).expect(201);
  view=await request(app).get(`/jobs/${job.id}`).expect(200);
  assert.equal(view.body.job.status,"on_hold");
  assert.equal(view.body.inspection_status,"running");
  await request(app).post(`/jobs/${job.id}/inspection/start`).send({}).expect(409);

  // Findings need at least one service or part for the estimate.
  await request(app).post(`/jobs/${job.id}/inspection/submit`).send({estimated_hours:1.5,findings:"Front pads worn"}).expect(400);
  await request(app).post(`/jobs/${job.id}/parts`).send({description:"Front brake pads",qty:1}).expect(201);
  await request(app).post(`/jobs/${job.id}/inspection/submit`).send({findings:""}).expect(400);
  await request(app).post(`/jobs/${job.id}/inspection/submit`).send({estimated_hours:1.5,findings:"Front pads worn",expected_status:"on_hold"}).expect(200);

  view=await request(app).get(`/jobs/${job.id}`).expect(200);
  assert.equal(view.body.job.status,"qc");
  assert.equal(view.body.inspection_status,"submitted");
  assert.equal(view.body.can_start,false,"Work still needs an approved quotation.");
  const logs=await db.select().from(jobTimeLogsTable).where(eq(jobTimeLogsTable.job_id,job.id));
  assert.equal(logs.length,1);assert.ok(logs[0].ended_at);assert.match(logs[0].notes??"",/^Inspection — /);
  const notes=await db.select().from(jobNotesTable).where(eq(jobNotesTable.job_id,job.id));
  assert.ok(notes.some(n=>n.note==="Inspection findings: Front pads worn"));
  const history=await db.select().from(jobStatusHistoryTable).where(eq(jobStatusHistoryTable.job_id,job.id));
  assert.ok(history.some(h=>h.to_status==="qc"&&/submitted inspection findings/.test(h.note??"")));
  await request(app).post(`/jobs/${job.id}/inspection/submit`).send({estimated_hours:1.5,findings:"Again"}).expect(409);

  // Admin sees the estimate and creates the quotation from the submitted items.
  const manager=await request(app).get(`/jobs/${job.id}?tenant=insp-test-${tenantId}`).set("x-fixture-role","admin").expect(200);
  assert.ok(manager.body.timeLogs.some((l:any)=>/^Inspection — /.test(l.notes)));
  // Submission already created the draft quotation; Move to Estimation reuses it without duplicates.
  const quote=await request(app).post(`/quotations/from-job/${job.id}?tenant=insp-test-${tenantId}`).set("x-fixture-role","admin").expect(200);
  assert.ok(quote.body.quotation.id);assert.equal(quote.body.added,0);
  console.log("PASS technician Start Inspection timer, required findings and items, submission to estimation, admin quotation");
} finally {
  await db.delete(tenantsTable).where(eq(tenantsTable.id,tenantId));
  await pool.end();
}
