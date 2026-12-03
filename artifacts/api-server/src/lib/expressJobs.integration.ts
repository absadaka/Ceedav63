import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db,pool,tenantsTable,usersTable,clientsTable,vehiclesTable,jobsTable,jobTimeLogsTable,jobNotesTable,invoicesTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import router from "../routes/index.js";
import { CHECK_IN_TERMS_VERSION } from "./jobCheckIn.js";
import { requireStageTransition } from "./jobTransitionPolicy.js";
import { parseHandoverInput } from "./jobHandover.js";
import { ObjectStorageService } from "./objectStorage.js";
import { approvedInvoiceReport } from "../services/completionReportEmail.js";

assert.equal(databaseConnectionConfig().environment,"development");
process.env.DEVELOPMENT_OUTBOUND_MESSAGING="";
const tenantId=randomUUID(),slug=`express-jobs-${tenantId}`;
try {
  await db.insert(tenantsTable).values({id:tenantId,name:"Express Jobs fixture",slug,plan:"professional",status:"active"});
  const [owner,tech]=await db.insert(usersTable).values(["owner","technician"].map(role=>({
    tenant_id:tenantId,role:role as any,name:`Fixture ${role}`,email:`${randomUUID()}@example.invalid`,is_active:true,
  }))).returning();
  const [customer]=await db.insert(clientsTable).values({tenant_id:tenantId,name:"Fixture customer"}).returning();
  const [vehicle]=await db.insert(vehiclesTable).values({tenant_id:tenantId,client_id:customer.id,make:"Toyota",model:"Camry",plate:"EJ-TEST",vin:"FIXTURE-VIN"}).returning();
  const app=express();app.use(express.json());app.use((req:any,_res,next)=>{
    const actor=req.get("x-fixture-role")==="technician"?tech:owner;
    req.user={id:actor.id,role:actor.role,name:actor.name,tenantId};
    req.tenant={id:tenantId,slug};req.log={error:()=>{},warn:()=>{},info:()=>{}};next();
  });app.use(router);
  const call=(method:"get"|"post"|"put"|"patch",path:string,technician=false)=>{
    const r=request(app)[method](`${path}${path.includes("?")?"&":"?"}tenant=${slug}`);
    return technician?r.set("x-fixture-role","technician"):r;
  };
  const created=await call("post","/jobs").send({type:"express_job",client_id:customer.id,vehicle_id:vehicle.id,technician_id:tech.id,bay:"1",customer_concern:"Oil service"}).expect(201);
  const job=created.body.job;assert.ok(job.id);assert.match(job.ref,/^EJ-/);assert.equal(job.status,"waiting");assert.equal(job.quotation_id,null);
  const [legacy]=await db.insert(jobsTable).values({tenant_id:tenantId,seq:99,ref:"QR-fixture",type:"quick_repair",status:"new"}).returning();
  assert.equal((await call("get","/jobs?type=express_job").expect(200)).body.data.length,1);
  assert.ok(!(await call("get","/jobs?type=service_job").expect(200)).body.data.some((j:any)=>j.id===job.id));
  assert.ok(!(await call("get","/jobs?type=quick_repair").expect(200)).body.data.some((j:any)=>j.id===job.id));
  await call("post",`/quotations/from-job/${job.id}`).send({}).expect(409);
  await call("post",`/invoices/from-job/${job.id}`).send({}).expect(409);
  for(const stage of ["new","qc","in_progress","waiting_parts","delivered","completed","paid","invoiced"]) {
    await call("post",`/jobs/${job.id}/status`).send({status:stage}).expect(409);
  }
  await call("post",`/jobs/${job.id}/status`).send({status:"on_hold"}).expect(409);
  await call("post",`/jobs/${job.id}/check-in`).send({
    mileage:1000,levelPercent:50,checkedInAt:new Date().toISOString(),concern:"Oil service",services:["Oil Change"],notes:"",
    advisorId:owner.id,valuablesAccepted:true,termsAccepted:true,termsVersion:CHECK_IN_TERMS_VERSION,
    signature:{mode:"typed",name:"Fixture customer"},photos:[],damage:[],
  }).expect(201);
  assert.equal((await db.select().from(jobsTable).where(eq(jobsTable.id,job.id)))[0].status,"waiting");
  await call("post",`/jobs/${job.id}/inspection/start`,true).send({expected_status:"waiting"}).expect(409);
  assert.equal((await call("get",`/jobs/${job.id}`,true)).body.can_start,false);
  await call("post",`/jobs/${job.id}/status`,true).send({status:"in_progress"}).expect(403);
  await call("post",`/jobs/${job.id}/status`,true).send({status:"completed"}).expect(409);
  await call("post",`/jobs/${job.id}/status`).send({status:"completed"}).expect(409);
  const part=(await call("post",`/jobs/${job.id}/parts`,true).send({description:"Oil service",qty:1}).expect(201)).body.part;
  await call("post",`/jobs/${job.id}/status`,true).send({status:"completed",expected_status:"waiting"}).expect(200);
  assert.equal((await db.select().from(jobsTable).where(eq(jobsTable.id,job.id)))[0].status,"completed");
  const logs=await db.select().from(jobTimeLogsTable).where(eq(jobTimeLogsTable.job_id,job.id));
  assert.equal(logs.length,0,"Express completion needs no separate inspection timer");
  assert.equal((await pool.query("SELECT count(*)::int AS count FROM job_reports WHERE job_id=$1",[job.id])).rows[0].count,0,"Express completion creates no report");
  assert.equal((await db.select().from(jobNotesTable).where(eq(jobNotesTable.job_id,job.id))).filter(n=>n.type==="report").length,0);
  assert.equal(await approvedInvoiceReport(tenantId,job.id),undefined);
  // Exercise the manager's Complete Job path as well as the technician's.
  await call("post",`/jobs/${job.id}/status`).send({
    status:"waiting",expected_status:"completed",confirmed:true,note:"Fixture owner correction",
  }).expect(200);
  await call("post",`/jobs/${job.id}/status`).send({status:"completed",expected_status:"waiting"}).expect(200);
  const missing=await call("post",`/invoices/from-job/${job.id}`).send({}).expect(409);
  assert.equal(missing.body.code,"work_summary_required");
  await call("put",`/jobs/${job.id}/work-summary`).send({summary:""}).expect(400);
  await call("put",`/jobs/${job.id}/work-summary`).send({summary:"Draft summary"}).expect(200);
  await call("put",`/jobs/${job.id}/work-summary`).send({summary:"The engine oil was replaced."}).expect(200);
  const jobView=(await call("get",`/jobs/${job.id}`).expect(200)).body;
  assert.equal(jobView.workSummary,"The engine oil was replaced.");
  assert.ok(!jobView.techNotes.some((n:any)=>n.type==="work_summary"),"Summary stays out of internal notes");
  const invoice=(await call("post",`/invoices/from-job/${job.id}`).send({}).expect(201)).body.invoice;
  assert.equal(invoice.notes,"The engine oil was replaced.","Invoice carries the work summary");
  await call("put",`/jobs/${job.id}/work-summary`).send({summary:"Changed later"}).expect(409);
  assert.ok(invoice.id);
  // Price after creating the zero-value draft, avoiding any Stripe call.
  await call("patch",`/jobs/${job.id}/parts/${part.id}`).send({unit_price:100}).expect(200);
  await call("post",`/invoices/${invoice.id}/sync`).send({}).expect(200);
  const signature=`data:image/png;base64,${Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),Buffer.alloc(220,1)]).toString("base64")}`;
  const handover={keysReturned:true,rating:5,signature};
  await call("post",`/jobs/${job.id}/status`).send({status:"invoiced"}).expect(409);
  await call("post",`/jobs/${job.id}/status`).send({status:"paid"}).expect(409);
  await call("post",`/jobs/${job.id}/status`).send({status:"delivered"}).expect(400);
  await call("post",`/jobs/${job.id}/status`).send({status:"delivered",handover}).expect(409);
  // Use a cash payment fixture: no provider call or customer message.
  const inv=(await call("get",`/invoices/${invoice.id}`).expect(200)).body.invoice;
  const detail=(await call("get",`/invoices/${invoice.id}`).expect(200)).body;
  assert.equal(detail.lineItems[0].description,"Oil service","Invoice uses the recorded work item");
  assert.equal(Number(detail.lineItems[0].qty),1);
  assert.deepEqual(detail.jobReport,[]);
  // No recipients and a fixture payment URL: exercise sending without providers.
  await db.update(invoicesTable).set({stripe_payment_url:"https://example.invalid/express-fixture"}).where(eq(invoicesTable.id,invoice.id));
  await call("post",`/invoices/${invoice.id}/send`).send({channels:["email"]}).expect(200);
  await call("post",`/invoices/${invoice.id}/payments`).send({amount:Number(inv.total),method:"cash"}).expect(201);
  await call("post",`/jobs/${job.id}/status`).send({status:"paid"}).expect(409);
  assert.equal((await db.select().from(jobsTable).where(eq(jobsTable.id,job.id)))[0].status,"completed");
  assert.equal((await call("get",`/invoices/${invoice.id}`).expect(200)).body.invoice.status,"paid");
  await call("post",`/jobs/${job.id}/status`).send({status:"delivered"}).expect(400);
  assert.equal(parseHandoverInput(handover,true).rating,5);
  assert.throws(()=>parseHandoverInput(handover),/Tick every/,"Job Cards still require vehicle condition confirmation");
  // Keep storage writes isolated: this fixture only tests transition/persistence,
  // not the object-storage provider.
  const original=ObjectStorageService.prototype.getObjectEntityReference;
  ObjectStorageService.prototype.getObjectEntityReference=function(){return {save:async()=>{}} as any;};
  try {
    await call("post",`/jobs/${job.id}/status`).send({status:"delivered",handover,expected_status:"completed"}).expect(200);
  } finally {ObjectStorageService.prototype.getObjectEntityReference=original;}
  const delivered=(await call("get",`/jobs/${job.id}`).expect(200)).body;
  assert.equal(delivered.job.status,"delivered");
  assert.equal(delivered.handover.keysReturned,true);
  assert.equal(delivered.handover.conditionConfirmed,undefined,"Express must not claim an unchecked vehicle condition");
  assert.equal((await db.select().from(jobsTable).where(eq(jobsTable.id,legacy.id)))[0].status,"new");
  assert.doesNotThrow(()=>requireStageTransition({from:"paid",to:"delivered",type:"express_job",role:"owner",invoiced:true}));
  console.log("PASS invoice-only Express: check-in, work-item completion without reports, auto-filled invoice, payment gates and signed delivery");
} finally {
  await db.delete(tenantsTable).where(eq(tenantsTable.id,tenantId));await pool.end();
}
