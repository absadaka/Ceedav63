import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db,pool,tenantsTable,usersTable,clientsTable,vehiclesTable,jobsTable,jobTimeLogsTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import router from "../routes/index.js";
import { CHECK_IN_TERMS_VERSION } from "./jobCheckIn.js";
import { requireStageTransition } from "./jobTransitionPolicy.js";
import { parseHandoverInput } from "./jobHandover.js";
import { ObjectStorageService } from "./objectStorage.js";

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
  const part=(await call("post",`/jobs/${job.id}/parts`,true).send({description:"Oil service",qty:1}).expect(201)).body.part;
  const draft=(await call("post",`/job-reports/job/${job.id}`,true).send({}).expect(201)).body;
  assert.equal(draft.report.body.tasks[0].status,"completed","Express tasks are pre-filled as completed");
  const body={...draft.report.body,
    tasks:[{id:randomUUID(),source_id:null,description:"Oil service",status:"completed",reason:""}],
    parts:[],comments:"Replaced engine oil and checked for leaks.",
  };
  const saved=(await call("put",`/job-reports/${draft.report.id}`,true).send({revision:draft.report.revision,body}).expect(200)).body.report;
  const submitted=(await call("post",`/job-reports/${saved.id}/action`,true).send({revision:saved.revision,action:"submit"}).expect(200)).body.report;
  assert.equal((await db.select().from(jobsTable).where(eq(jobsTable.id,job.id)))[0].status,"completed");
  const logs=await db.select().from(jobTimeLogsTable).where(eq(jobTimeLogsTable.job_id,job.id));
  assert.equal(logs.length,0,"Express completion needs no separate inspection timer");
  await call("post",`/job-reports/${saved.id}/action`).send({revision:submitted.revision,action:"approve"}).expect(200);
  const invoice=(await call("post",`/invoices/from-job/${job.id}`).send({}).expect(201)).body.invoice;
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
  console.log("PASS three-stage Express: signed check-in, pre-filled completion, invoice/payment gates, quick signed delivery and legacy isolation");
} finally {
  await db.delete(tenantsTable).where(eq(tenantsTable.id,tenantId));await pool.end();
}
