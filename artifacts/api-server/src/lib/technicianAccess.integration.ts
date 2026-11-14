import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { db, pool, tenantsTable, usersTable, clientsTable, vehiclesTable, bookingsTable,
  jobsTable, jobAssignmentsTable, quotationsTable, quoteLineItemsTable, jobPartsTable, jobNotesTable, jobStatusHistoryTable, catalogItemsTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import router from "../routes/index.js";
import { approveCurrentQuotation, withJobQuoteRevision } from "../services/quotationRevision.js";

assert.equal(databaseConnectionConfig().environment,"development","Never run this fixture against production.");
const tenantId=randomUUID(), otherTenant=randomUUID();
try {
  await db.insert(tenantsTable).values([{id:tenantId,name:"Technician access test",slug:`tech-test-${tenantId}`},{id:otherTenant,name:"Other isolated fixture",slug:`tech-other-${otherTenant}`}]);
  const [tech,admin,advisor,otherTech]=await db.insert(usersTable).values(["technician","admin","service_advisor","technician"].map((role:any)=>({tenant_id:tenantId,role,name:`Fixture ${role}`,email:`${randomUUID()}@example.invalid`}))).returning();
  const [client]=await db.insert(clientsTable).values({tenant_id:tenantId,name:"Fixture customer",email:"hidden-customer@example.invalid",phone:"HIDDEN-PHONE"}).returning();
  const [vehicle]=await db.insert(vehiclesTable).values({tenant_id:tenantId,client_id:client.id,make:"Toyota",model:"Camry",plate:"TECH-TEST"}).returning();
  const [booking]=await db.insert(bookingsTable).values({tenant_id:tenantId,seq:1,ref:"BK-test",client_id:client.id,vehicle_id:vehicle.id,scheduled_at:new Date(),notes:"Brake noise"}).returning();
  const [quote]=await db.insert(quotationsTable).values({tenant_id:tenantId,seq:1,ref:"QT-test",client_id:client.id,vehicle_id:vehicle.id,status:"draft"}).returning();
  const [job,hidden,unassigned,otherAssigned,expressJob,coAssigned]=await db.insert(jobsTable).values([
    {tenant_id:tenantId,seq:1,ref:"JC-visible",status:"on_hold",type:"service_job",quotation_id:quote.id,client_id:client.id,vehicle_id:vehicle.id,technician_id:tech.id},
    {tenant_id:tenantId,seq:2,ref:"JC-delivered",status:"delivered",type:"service_job",client_id:client.id},
    {tenant_id:tenantId,seq:3,ref:"JC-unassigned",status:"on_hold",type:"service_job"},
    {tenant_id:tenantId,seq:4,ref:"JC-other-tech",status:"on_hold",type:"service_job",technician_id:otherTech.id},
    {tenant_id:tenantId,seq:5,ref:"EX-mine",status:"new",type:"quick_repair",technician_id:tech.id,client_id:client.id,vehicle_id:vehicle.id},
    {tenant_id:tenantId,seq:6,ref:"JC-multi-tech",status:"on_hold",type:"service_job",technician_id:otherTech.id},
  ]).returning();
  const [assignment]=await db.insert(jobAssignmentsTable).values({tenant_id:tenantId,job_id:coAssigned.id,technician_id:tech.id}).returning();
  const [foreign]=await db.insert(jobsTable).values({tenant_id:otherTenant,seq:1,ref:"JC-foreign",status:"on_hold"}).returning();
  const [catalog]=await db.insert(catalogItemsTable).values({tenant_id:tenantId,type:"part",name:"Brake pads",unit_price:"250",cost_price:"50"}).returning();
  const app=express();app.use(express.json());app.use((req:any,_res,next)=>{
    const actor=req.get("x-fixture-role")==="other-technician"?otherTech:req.get("x-fixture-role")==="admin"?admin:req.get("x-fixture-role")==="service_advisor"?advisor:tech;
    req.user={id:actor.id,role:actor.role,tenantId,name:actor.name};req.tenant={id:tenantId,slug:`tech-test-${tenantId}`};next();
  });app.use(router);
  const privateFields=/hidden-customer|HIDDEN-PHONE|unit_price|cost_price|line_total|quotation_id|client_email|client_phone|quoteBalance|quoteLineItems/;
  for(const path of ["/jobs","/jobs/kanban",`/jobs/${job.id}`,"/settings/catalog"]) {
    const r=await request(app).get(`${path}?tenant=untrusted-other-tenant`).expect(200);
    assert.doesNotMatch(JSON.stringify(r.body),privateFields, path);
    assert.ok(!JSON.stringify(r.body).includes("JC-delivered"));
    assert.ok(!JSON.stringify(r.body).includes("JC-unassigned"));
    assert.ok(!JSON.stringify(r.body).includes("JC-other-tech"));
  }
  for(const path of ["/bookings",`/bookings/${booking.id}`,"/invoices","/quotations","/clients","/vehicles","/team","/dashboard","/settings","/settings/catalog/export",`/jobs/${job.id}/check-in`,`/jobs/${job.id}/time`]) {
    await request(app).get(path).expect(403);
    await request(app).post(path).send({}).expect(403);
  }
  for(const target of [hidden.id,foreign.id,unassigned.id,otherAssigned.id]) {
    await request(app).get(`/jobs/${target}`).expect(404);
    await request(app).post(`/jobs/${target}/notes`).send({note:"Not assigned"}).expect(404);
    await request(app).post(`/jobs/${target}/parts`).send({description:"Not assigned",qty:1}).expect(404);
    await request(app).post(`/jobs/${target}/status`).send({status:"in_progress"}).expect(404);
  }
  await request(app).get(`/jobs/${coAssigned.id}`).expect(200);
  await request(app).delete(`/jobs/${coAssigned.id}/assign/${assignment.id}?tenant=tech-test-${tenantId}`).set("x-fixture-role","admin").expect(200);
  await request(app).get(`/jobs/${coAssigned.id}`).expect(404);
  const lead=await request(app).post(`/jobs/${coAssigned.id}/assign?tenant=tech-test-${tenantId}`).set("x-fixture-role","admin").send({technician_id:tech.id,is_lead:"true"}).expect(201);
  await request(app).get(`/jobs/${coAssigned.id}`).expect(200);
  await request(app).delete(`/jobs/${coAssigned.id}/assign/${lead.body.assignment.id}?tenant=tech-test-${tenantId}`).set("x-fixture-role","admin").expect(200);
  await request(app).get(`/jobs/${coAssigned.id}`).expect(404);
  assert.equal((await db.select({technician_id:jobsTable.technician_id}).from(jobsTable).where(eq(jobsTable.id,coAssigned.id)))[0].technician_id,null);
  // Reassigning a checked-in Job Card must make it visible before an admin
  // advances it to on_hold; it remains approval-gated and assignment-scoped.
  await db.update(jobsTable).set({status:"waiting",technician_id:tech.id}).where(eq(jobsTable.id,coAssigned.id));
  const waitingList=await request(app).get("/jobs?type=service_job").expect(200);
  assert.ok(waitingList.body.data.some((j:any)=>j.id===coAssigned.id && j.technician_stage==="on_hold"));
  const waitingDetail=await request(app).get(`/jobs/${coAssigned.id}`).expect(200);
  assert.equal(waitingDetail.body.read_only,false);
  assert.equal(waitingDetail.body.can_start,false);
  await request(app).post(`/jobs/${coAssigned.id}/notes`).send({note:"Checked-in inspection note"}).expect(201);
  await request(app).post(`/jobs/${coAssigned.id}/parts`).send({description:"Inspection service",qty:1}).expect(201);
  const blockedStart=await request(app).post(`/jobs/${coAssigned.id}/status`).send({status:"in_progress"}).expect(409);
  assert.match(JSON.stringify(blockedStart.body),/Customer approval is required/);
  await db.update(jobsTable).set({technician_id:otherTech.id}).where(eq(jobsTable.id,coAssigned.id));
  await request(app).get(`/jobs/${coAssigned.id}`).expect(404);
  assert.ok(!(await request(app).get("/jobs").expect(200)).body.data.some((j:any)=>j.id===coAssigned.id));
  const expressList=await request(app).get("/jobs?type=quick_repair").expect(200);
  assert.deepEqual(expressList.body.data.map((j:any)=>j.id),[expressJob.id]);
  // Express can start without a quotation; the report is mandatory and completion is not payment.
  await request(app).post(`/jobs/${expressJob.id}/status`).send({status:"completed",note:"Skipped work"}).expect(403);
  await request(app).post(`/jobs/${expressJob.id}/status`).send({status:"in_progress",expected_status:"new"}).expect(200);
  const timedStart=await request(app).get(`/jobs/${expressJob.id}`).expect(200);
  assert.equal(timedStart.body.timeLogs.length,1);
  assert.equal(timedStart.body.timeLogs[0].ended_at,null);
  await request(app).post(`/jobs/${expressJob.id}/status`).send({status:"completed",note:"   "}).expect(400);
  const expressReport="Changed oil and filter. Checked for leaks.";
  await request(app).post(`/jobs/${expressJob.id}/status`).send({status:"completed",note:expressReport,expected_status:"in_progress"}).expect(200);
  const timedEnd=await request(app).get(`/jobs/${expressJob.id}`).expect(200);
  assert.equal(timedEnd.body.timeLogs.length,1);
  assert.ok(timedEnd.body.timeLogs[0].ended_at);
  assert.ok(timedEnd.body.totalMinutes>=0);
  const expressManager=await request(app).get(`/jobs/${expressJob.id}?tenant=tech-test-${tenantId}`).set("x-fixture-role","admin").expect(200);
  assert.equal(expressManager.body.job.status,"completed");
  assert.ok(expressManager.body.reportNotes.some((n:any)=>n.note===expressReport && n.created_by===tech.id));
  await request(app).get(`/jobs/${expressJob.id}`).set("x-fixture-role","other-technician").expect(404);
  const invoice=await request(app).post(`/invoices/from-job/${expressJob.id}?tenant=tech-test-${tenantId}`).set("x-fixture-role","admin").send({}).expect(201);
  const invoiceId=invoice.body.invoice.id;
  const invoiceView=await request(app).get(`/invoices/${invoiceId}?tenant=tech-test-${tenantId}`).set("x-fixture-role","admin").expect(200);
  assert.ok(invoiceView.body.jobReport.some((n:any)=>n.note===expressReport));
  const token=await request(app).get(`/invoices/${invoiceId}/pdf-token?tenant=tech-test-${tenantId}`).set("x-fixture-role","admin").expect(200);
  const pdf=await request(app).get(`/invoices/${invoiceId}/pdf?tenant=tech-test-${tenantId}&doc_token=${encodeURIComponent(token.body.token)}`).set("x-fixture-role","admin").expect(200);
  assert.ok(pdf.text.includes(expressReport),"Customer invoice includes the technician report");
  await request(app).get(`/invoices/${invoiceId}`).expect(403);
  await request(app).post("/bookings").send({}).expect(403);
  await request(app).post(`/jobs/${job.id}/status`).send({status:"in_progress"}).expect(409);
  await request(app).post(`/jobs/${job.id}/status`).send({status:"waiting"}).expect(400);
  await request(app).put(`/jobs/${job.id}`).send({technician_note:"Bypass"}).expect(403);
  await request(app).post(`/jobs/${job.id}/parts`).send({description:"Tamper",qty:1,unit_price:1}).expect(400);
  await request(app).post(`/jobs/${job.id}/parts`).send({description:"Brake pads",qty:2,catalog_item_id:catalog.id}).expect(201);
  await request(app).post(`/jobs/${job.id}/parts`).send({description:"Brake inspection",qty:1}).expect(201);
  const [part]=await db.select().from(jobPartsTable).where(and(eq(jobPartsTable.job_id,job.id),eq(jobPartsTable.description,"Brake pads")));
  assert.equal(Number(part.unit_price),250,"Catalog price remains server-side, not zeroed by technician.");
  assert.equal((await db.select().from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quotation_id,quote.id))).length,2);
  await request(app).post(`/jobs/${job.id}/notes`).send({note:"Checked brakes"}).expect(201);
  await approveCurrentQuotation(quote.id,tenantId);
  for(const body of [{description:"Unauthorized addition",qty:1}])await request(app).post(`/jobs/${job.id}/parts`).send(body).expect(403);
  await request(app).post(`/jobs/${job.id}/notes`).send({note:"Unauthorized revision"}).expect(403);
  await request(app).put(`/jobs/${job.id}?tenant=tech-test-${tenantId}`).set("x-fixture-role","service_advisor").send({technician_note:"Attempted approved change"}).expect(403);
  await request(app).post(`/jobs/${job.id}/notes?tenant=tech-test-${tenantId}`).set("x-fixture-role","service_advisor").send({note:"Attempted approved note"}).expect(403);
  await request(app).put(`/jobs/${job.id}?tenant=tech-test-${tenantId}`).set("x-fixture-role","admin").send({technician_note:"Authorized Admin review"}).expect(200);
  await request(app).patch(`/jobs/${job.id}/parts/${part.id}`).send({qty:3}).expect(403);
  await request(app).delete(`/jobs/${job.id}/parts/${part.id}`).expect(403);
  await assert.rejects(withJobQuoteRevision(job.id,tenantId,advisor.id,async()=>null),/Only an Admin or Owner/);
  await request(app).post(`/jobs/${job.id}/status`).send({status:"in_progress",expected_status:"on_hold"}).expect(200);
  await request(app).post(`/jobs/${job.id}/status`).send({status:"on_hold"}).expect(400);
  await request(app).post(`/jobs/${job.id}/status`).send({status:"on_hold",confirmed:true,reason:"Owner needs to review a new issue",expected_status:"in_progress"}).expect(200);
  await request(app).post(`/jobs/${job.id}/notes`).send({note:"Still locked after returning"}).expect(403);
  assert.equal((await db.select().from(jobNotesTable).where(eq(jobNotesTable.job_id,job.id))).filter(n=>n.type==="technician").length,1);
  const history=await db.select().from(jobStatusHistoryTable).where(eq(jobStatusHistoryTable.job_id,job.id));
  assert.equal(history.length,2);assert.ok(history.every(h=>h.changed_by===tech.id));
  assert.equal((await db.select().from(quotationsTable).where(eq(quotationsTable.id,quote.id)))[0].status,"approved");
  await request(app).post(`/jobs/${job.id}/status`).send({status:"in_progress",expected_status:"on_hold"}).expect(200);
  const serviceReport="Replaced brake pads and road-tested braking.";
  const completions=await Promise.all([1,2].map(()=>request(app).post(`/jobs/${job.id}/status`).send({status:"completed",note:serviceReport,expected_status:"in_progress"})));
  assert.deepEqual(completions.map(r=>r.status).sort(),[200,404],"Concurrent completion produces one report and one transition");
  const reports=await db.select().from(jobNotesTable).where(and(eq(jobNotesTable.job_id,job.id),eq(jobNotesTable.type,"report")));
  assert.equal(reports.length,1);assert.equal(reports[0].created_by,tech.id);assert.equal(reports[0].note,serviceReport);
  const completedView=await request(app).get(`/jobs/${job.id}`).expect(200);
  assert.equal(completedView.body.read_only,true);
  assert.doesNotMatch(JSON.stringify(completedView.body),privateFields);
  await request(app).post(`/jobs/${job.id}/notes`).send({note:"Cannot edit completed job"}).expect(404);
  // Delivery/reassignment does not remove personal history or make it editable.
  await db.update(jobsTable).set({status:"delivered",technician_id:otherTech.id}).where(eq(jobsTable.id,job.id));
  await request(app).get(`/jobs/${job.id}`).expect(200);
  const archived=await db.insert(jobsTable).values(Array.from({length:51},(_,i)=>({tenant_id:tenantId,seq:100+i,ref:`JC-archive-${i}`,type:"service_job",status:"delivered" as const,completed_at:new Date("2020-01-01")}))).returning({id:jobsTable.id});
  await db.insert(jobStatusHistoryTable).values(archived.map(j=>({tenant_id:tenantId,job_id:j.id,from_status:"in_progress" as const,to_status:"completed" as const,changed_by:tech.id})));
  const first=await request(app).get("/jobs?view=history&limit=50&page=1").expect(200);
  const second=await request(app).get("/jobs?view=history&limit=50&page=2").expect(200);
  assert.equal(first.body.total,53);assert.equal(first.body.data.length,50);assert.equal(second.body.data.length,3);
  assert.equal(new Set([...first.body.data,...second.body.data].map((j:any)=>j.id)).size,53);
  const searched=await request(app).get("/jobs?view=history&search=JC-archive-50").expect(200);
  assert.equal(searched.body.total,1);
  // Admin revisions remain possible and still revoke customer approval.
  await withJobQuoteRevision(job.id,tenantId,admin.id,async tx=>{
    await tx.update(jobPartsTable).set({qty:"3"}).where(eq(jobPartsTable.id,part.id));
  });
  assert.equal((await db.select().from(quotationsTable).where(eq(quotationsTable.id,quote.id)))[0].status,"draft");
  console.log("PASS assigned-only access, Express, no Bookings, atomic report completion, customer invoice output, personal paginated history, privacy and approval locks");
} finally {
  await db.delete(tenantsTable).where(eq(tenantsTable.id,tenantId));
  await db.delete(tenantsTable).where(eq(tenantsTable.id,otherTenant));
  await pool.end();
}
