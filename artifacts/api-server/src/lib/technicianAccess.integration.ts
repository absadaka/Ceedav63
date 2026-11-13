import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { db, pool, tenantsTable, usersTable, clientsTable, vehiclesTable, bookingsTable,
  jobsTable, quotationsTable, quoteLineItemsTable, jobPartsTable, jobNotesTable, jobStatusHistoryTable, catalogItemsTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import router from "../routes/index.js";
import { approveCurrentQuotation, withJobQuoteRevision } from "../services/quotationRevision.js";

assert.equal(databaseConnectionConfig().environment,"development","Never run this fixture against production.");
const tenantId=randomUUID(), otherTenant=randomUUID();
try {
  await db.insert(tenantsTable).values([{id:tenantId,name:"Technician access test",slug:`tech-test-${tenantId}`},{id:otherTenant,name:"Other isolated fixture",slug:`tech-other-${otherTenant}`}]);
  const [tech,admin,advisor]=await db.insert(usersTable).values(["technician","admin","service_advisor"].map((role:any)=>({tenant_id:tenantId,role,name:`Fixture ${role}`,email:`${randomUUID()}@example.invalid`}))).returning();
  const [client]=await db.insert(clientsTable).values({tenant_id:tenantId,name:"Fixture customer",email:"hidden-customer@example.invalid",phone:"HIDDEN-PHONE"}).returning();
  const [vehicle]=await db.insert(vehiclesTable).values({tenant_id:tenantId,client_id:client.id,make:"Toyota",model:"Camry",plate:"TECH-TEST"}).returning();
  const [booking]=await db.insert(bookingsTable).values({tenant_id:tenantId,seq:1,ref:"BK-test",client_id:client.id,vehicle_id:vehicle.id,scheduled_at:new Date(),notes:"Brake noise"}).returning();
  const [quote]=await db.insert(quotationsTable).values({tenant_id:tenantId,seq:1,ref:"QT-test",client_id:client.id,vehicle_id:vehicle.id,status:"draft"}).returning();
  const [job,hidden]=await db.insert(jobsTable).values([
    {tenant_id:tenantId,seq:1,ref:"JC-visible",status:"on_hold",type:"service_job",quotation_id:quote.id,client_id:client.id,vehicle_id:vehicle.id,technician_id:tech.id},
    {tenant_id:tenantId,seq:2,ref:"JC-delivered",status:"delivered",type:"service_job",client_id:client.id},
  ]).returning();
  const [foreign]=await db.insert(jobsTable).values({tenant_id:otherTenant,seq:1,ref:"JC-foreign",status:"on_hold"}).returning();
  const [catalog]=await db.insert(catalogItemsTable).values({tenant_id:tenantId,type:"part",name:"Brake pads",unit_price:"250",cost_price:"50"}).returning();
  const app=express();app.use(express.json());app.use((req:any,_res,next)=>{
    const actor=req.get("x-fixture-role")==="admin"?admin:req.get("x-fixture-role")==="service_advisor"?advisor:tech;
    req.user={id:actor.id,role:actor.role,tenantId,name:actor.name};next();
  });app.use(router);
  const privateFields=/hidden-customer|HIDDEN-PHONE|unit_price|cost_price|line_total|quotation_id|client_email|client_phone|quoteBalance|quoteLineItems/;
  for(const path of ["/jobs","/jobs/kanban",`/jobs/${job.id}`,"/bookings",`/bookings/${booking.id}`,"/settings/catalog"]) {
    const r=await request(app).get(`${path}?tenant=untrusted-other-tenant`).expect(200);
    assert.doesNotMatch(JSON.stringify(r.body),privateFields, path);
    assert.ok(!JSON.stringify(r.body).includes("JC-delivered"));
  }
  for(const path of ["/invoices","/quotations","/clients","/vehicles","/team","/dashboard","/settings","/settings/catalog/export",`/jobs/${job.id}/check-in`,`/jobs/${job.id}/time`]) {
    await request(app).get(path).expect(403);
    await request(app).post(path).send({}).expect(403);
  }
  for(const target of [hidden.id,foreign.id])await request(app).get(`/jobs/${target}`).expect(404);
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
  // Admin revisions remain possible and still revoke customer approval.
  await withJobQuoteRevision(job.id,tenantId,admin.id,async tx=>{
    await tx.update(jobPartsTable).set({qty:"3"}).where(eq(jobPartsTable.id,part.id));
  });
  assert.equal((await db.select().from(quotationsTable).where(eq(quotationsTable.id,quote.id)))[0].status,"draft");
  console.log("PASS technician privacy, two stages, booking read-only, catalog pricing integrity, approval locks, named return audit, and Admin revision");
} finally {
  await db.delete(tenantsTable).where(eq(tenantsTable.id,tenantId));
  await db.delete(tenantsTable).where(eq(tenantsTable.id,otherTenant));
  await pool.end();
}
