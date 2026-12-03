import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import express from "express";
import request from "supertest";
import sharp from "sharp";
import { eq, and } from "drizzle-orm";
import { db,pool,tenantsTable,usersTable,clientsTable,vehiclesTable,jobsTable,jobPartsTable,jobNotesTable,catalogItemsTable,sessionsTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import { tenantMiddleware } from "../middleware/requireTenant.js";
import router from "../routes/index.js";
import { ObjectStorageService } from "./objectStorage.js";

assert.equal(databaseConnectionConfig().environment,"development");
// Real-provider sends are opt-in for interactive preview use, never for fixtures.
process.env.DEVELOPMENT_OUTBOUND_MESSAGING = "";
const tenantId=randomUUID(),foreignId=randomUUID(),slug=`report-test-${tenantId}`;
const storage=new ObjectStorageService();
try {
  await db.insert(tenantsTable).values([{id:tenantId,slug,name:"Report test workshop"},{id:foreignId,slug:`foreign-${foreignId}`,name:"Other workshop"}]);
  const [tech,admin,advisor,other,manager]=await db.insert(usersTable).values(["technician","admin","service_advisor","technician","owner"].map(role=>({
    tenant_id:tenantId,role:role as any,name:`Fixture ${role}`,email:`${randomUUID()}@example.invalid`,is_active:true,
  }))).returning();
  const [customer]=await db.insert(clientsTable).values({tenant_id:tenantId,name:"Fixture customer",email:"never-send@example.invalid",phone:"PRIVATE-CONTACT"}).returning();
  const [vehicle]=await db.insert(vehiclesTable).values({tenant_id:tenantId,client_id:customer.id,make:"BMW",model:"X5",plate:"TEST",vin:"TEST-VIN"}).returning();
  const [catalog]=await db.insert(catalogItemsTable).values({tenant_id:tenantId,type:"part",name:"Oil filter",unit_price:"50",cost_price:"15"}).returning();
  const [job]=await db.insert(jobsTable).values({tenant_id:tenantId,seq:1,ref:"EX-REPORT-TEST",type:"express_job",status:"on_hold",technician_id:tech.id,client_id:customer.id,vehicle_id:vehicle.id}).returning();
  await db.insert(jobNotesTable).values({tenant_id:tenantId,job_id:job.id,type:"check_in",created_by:admin.id,
    note:JSON.stringify({version:1,recordedAt:new Date().toISOString(),signature:{mode:"typed",name:"Fixture customer"},termsAccepted:true})});
  await db.insert(jobPartsTable).values({tenant_id:tenantId,job_id:job.id,catalog_item_id:catalog.id,description:"Oil filter",qty:"1",unit_price:"50",line_total:"50"});
  await pool.query("INSERT INTO job_time_logs(tenant_id,job_id,technician_id,started_at) VALUES($1,$2,$3,now()-interval '5 minutes')",[tenantId,job.id,tech.id]);
  const [foreignJob]=await db.insert(jobsTable).values({tenant_id:foreignId,seq:1,ref:"EX-FOREIGN",status:"on_hold",type:"express_job"}).returning();
  const tokens=new Map<string,string>();
  for(const person of [tech,admin,advisor,other,manager]){
    const token=randomUUID();tokens.set(person.id,token);
    await db.insert(sessionsTable).values({user_id:person.id,token_hash:createHash("sha256").update(token).digest("hex"),expires_at:new Date(Date.now()+3600000)});
  }
  const app=express();app.use(express.json({limit:"2mb"}));app.use(tenantMiddleware);app.use(router);
  const call=(method:"get"|"post"|"put",path:string,person=tech)=>request(app)[method](`${path}?tenant=${slug}`).set("x-session-token",tokens.get(person.id)!);
  const root="/job-reports";
  await call("get",`${root}/job/${foreignJob.id}`).expect(404);
  await call("get",`${root}/job/${job.id}`,other).expect(403);
  const created=await call("post",`${root}/job/${job.id}`).send({}).expect(201);
  let report=created.body.report;
  assert.equal(report.status,"draft");assert.equal(created.body.defaults.inspections.length,0);
  assert.equal(report.body.parts[0].name,"Oil filter");
  assert.doesNotMatch(JSON.stringify(created.body),/PRIVATE-CONTACT|never-send|unit_price|cost_price/);
  const rootReport=`${root}/${report.id}`;
  await call("post",`${rootReport}/action`).send({revision:report.revision,action:"approve"}).expect(403);
  await call("post",`${rootReport}/action`).send({revision:report.revision,action:"submit"}).expect(400);
  await call("put",rootReport).send({revision:999,body:report.body}).expect(409);
  const bytes=await sharp({create:{width:160,height:100,channels:3,background:"#161aff"}}).jpeg().toBuffer();
  const upload=await call("post",`${rootReport}/upload`).send({name:"before.jpg",size:bytes.length,contentType:"image/jpeg"}).expect(200);
  const put=await fetch(upload.body.uploadURL,{method:"PUT",headers:{"Content-Type":"image/jpeg"},body:bytes});
  assert.equal(put.ok,true,"Direct private upload");
  const asset=upload.body.asset_id;
  await call("post",`${rootReport}/assets/${asset}/confirm`).send({}).expect(200);
  await call("get",`${rootReport}/assets/${asset}`,other).expect(403);
  await call("get",`${rootReport}/assets/${asset}`).expect(200).expect("Content-Type",/image\/jpeg/);
  const body=report.body;
  body.tasks=[{id:randomUUID(),source_id:null,description:"Engine oil and filter replacement",status:"completed",reason:""}];
  body.parts[0].status="installed";
  // Legacy optional details remain stored, but Express no longer displays them.
  body.inspections=[{id:randomUUID(),name:"Brakes",status:"attention",reading:3,unit:"mm",comments:"Front pads measured."}];
  body.findings=[{id:randomUUID(),description:"Front brake pads need attention.",severity:"attention",recommendation:"Replace at next service.",timing:"next_service"}];
  body.photos=[{id:randomUUID(),asset_id:asset,label:"before",caption:"Before inspection",annotation:"Front brake pad",related_id:body.findings[0].id}];
  body.comments="Changed engine oil and filter. Checked for leaks; none observed.";
  const bad=structuredClone(body);bad.photos[0].asset_id=randomUUID();
  await call("put",rootReport).send({revision:report.revision,body:bad}).expect(400);
  const saved=await call("put",rootReport).send({revision:report.revision,body}).expect(200);report=saved.body.report;
  // Both managers start from the same revision. Exactly one writer may win.
  const baseRevision=report.revision;
  const competing=await Promise.all([admin,manager].map((person,index)=>
    call("put",rootReport,person).send({revision:baseRevision,body:{...body,comments:`Manager ${index} saved final checks.`}})));
  assert.deepEqual(competing.map(r=>r.status).sort(),[200,409]);
  const winner=competing.find(r=>r.status===200)!.body.report;
  report=(await call("get",rootReport,admin).expect(200)).body.report;
  assert.equal(report.revision,baseRevision+1);
  assert.deepEqual(report.body,winner.body,"Losing manager cannot overwrite winner");
  // A lost acknowledgement is retried with the old revision, never replayed
  // over a later writer. All report content must remain unchanged.
  await call("put",rootReport,manager).send({revision:baseRevision,body}).expect(409);
  await call("post",`${rootReport}/action`,admin).send({revision:baseRevision,action:"submit"}).expect(409);
  assert.deepEqual((await call("get",rootReport,admin).expect(200)).body.report,report);
  report=(await call("put",rootReport,admin).send({revision:report.revision,body}).expect(200)).body.report;
  const pdf=await call("post",`${rootReport}/preview`).send({revision:report.revision}).buffer(true).parse((res,done)=>{
    const chunks:Buffer[]=[];res.on("data",c=>chunks.push(c));res.on("end",()=>done(null,Buffer.concat(chunks)));
  }).expect(200);
  assert.equal(pdf.body.subarray(0,4).toString(),"%PDF");
  await writeFile("/tmp/ceeda-completion-report-test.pdf",pdf.body);
  const submitted=await call("post",`${rootReport}/action`).send({revision:report.revision,action:"submit"}).expect(200);report=submitted.body.report;
  assert.equal(report.status,"submitted");
  const [completed]=await db.select().from(jobsTable).where(eq(jobsTable.id,job.id));assert.equal(completed.status,"completed");
  const {rows:times}=await pool.query("SELECT ended_at,minutes FROM job_time_logs WHERE job_id=$1",[job.id]);assert.ok(times[0].ended_at);assert.ok(times[0].minutes>=5);
  await call("put",rootReport).send({revision:report.revision,body}).expect(409);
  await call("post",`${rootReport}/share`,admin).send({revision:report.revision,channels:["email"]}).expect(409);
  const rejected=await call("post",`${rootReport}/action`,advisor).send({revision:report.revision,action:"reject",reason:"Clarify final checks."}).expect(200);report=rejected.body.report;
  const corrected=await call("put",rootReport).send({revision:report.revision,body:{...body,comments:body.comments+" Rechecked oil level."}}).expect(200);report=corrected.body.report;
  report=(await call("post",`${rootReport}/action`).send({revision:report.revision,action:"submit"}).expect(200)).body.report;
  report=(await call("post",`${rootReport}/action`,admin).send({revision:report.revision,action:"approve"}).expect(200)).body.report;
  assert.equal(report.status,"approved");
  const {rows:notes}=await pool.query("SELECT note FROM job_notes WHERE id=$1",[report.report_note_id]);assert.match(notes[0].note,/Rechecked oil level/);
  const shared=await call("post",`${rootReport}/share`,advisor).send({revision:report.revision,channels:["email"]}).expect(200);
  assert.equal(shared.body.results.email.success,false);assert.equal(shared.body.results.email.error,"outgoing_email_disabled_in_testing");
  const {rows:sends}=await pool.query("SELECT status FROM message_log WHERE document_id=$1",[report.id]);assert.equal(sends[0].status,"failed");
  await call("post",`${rootReport}/action`,admin).send({revision:report.revision,action:"amend"}).expect(400);
  report=(await call("post",`${rootReport}/action`,admin).send({revision:report.revision,action:"amend",reason:"Additional follow-up detail."}).expect(200)).body.report;
  assert.equal(report.version,2);
  const {rows:approvedSnapshots}=await pool.query("SELECT snapshot FROM job_report_history WHERE report_id=$1 AND action='approve'",[report.id]);
  assert.equal(approvedSnapshots[0].snapshot.status,"approved");assert.equal(approvedSnapshots[0].snapshot.version,1);
  const {rows:[approvedEvent]}=await pool.query("SELECT id FROM job_report_history WHERE report_id=$1 AND action='approve'",[report.id]);
  await call("post",`${rootReport}/preview`).send({revision:report.revision,history_id:approvedEvent.id}).expect(200).expect("Content-Type",/application\/pdf/);
  if(process.env.RUN_REPORT_BROWSER==="1"){
    const [reviewJob,emptyJob]=await db.insert(jobsTable).values([3,4].map(seq=>({
      tenant_id:tenantId,seq,ref:`JC-REPORT-${seq}`,type:"service_job" as const,status:"completed" as const,
      technician_id:seq===3?tech.id:null,client_id:customer.id,vehicle_id:vehicle.id,
    }))).returning();
    let review=(await call("post",`/job-reports/job/${reviewJob.id}`).send({}).expect(201)).body.report;
    const reviewBody={...review.body,tasks:[{id:randomUUID(),description:"Final checks completed",status:"completed",reason:""}],comments:"Vehicle checked and work completed."};
    review=(await call("put",`/job-reports/${review.id}`).send({revision:review.revision,body:reviewBody}).expect(200)).body.report;
    await call("post",`/job-reports/${review.id}/action`).send({revision:review.revision,action:"submit"}).expect(200);
    const session=(person:any)=>({sessionToken:tokens.get(person.id),tenantId,tenantSlug:slug,name:person.name,email:person.email,role:person.role});
    const output=execFileSync(process.execPath,["../web-app/tests/completion-report.browser.test.mjs"],{
      cwd:process.cwd(),env:{...process.env,REPORT_BROWSER_FIXTURE:JSON.stringify({tech:session(tech),admin:session(admin),manager:session(manager),jobId:job.id,reviewJobId:reviewJob.id,emptyJobId:emptyJob.id})},
      timeout:240000,encoding:"utf8",
    });console.log(output.trim());
  }
  const {rows:policies}=await pool.query("SELECT tablename FROM pg_policies WHERE policyname='report_tenant_isolation'");
  assert.equal(policies.length,8);
  console.log("PASS authenticated report workflow: prefill, private evidence, PDF, submission/timer, correction, approval, invoice text, safe test sharing, immutable approved history and tenant policies.");
} finally {
  const {rows:assets}=await pool.query("SELECT object_path FROM job_report_assets WHERE tenant_id=$1",[tenantId]);
  for(const asset of assets) await storage.getObjectEntityFile(asset.object_path).then(file=>file.delete()).catch(()=>{});
  await pool.query("DELETE FROM job_reports WHERE tenant_id=$1",[tenantId]);
  await db.delete(tenantsTable).where(eq(tenantsTable.id,tenantId));
  await db.delete(tenantsTable).where(eq(tenantsTable.id,foreignId));
  await pool.end();
}
