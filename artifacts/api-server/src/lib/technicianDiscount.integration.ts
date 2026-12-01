import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db, pool, tenantsTable, usersTable, jobsTable, quotationsTable, quoteLineItemsTable, jobPartsTable, catalogItemsTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import router from "../routes/index.js";
import { contextAndDefaults, envelope, validateReferences } from "../services/completionReports.js";

assert.equal(databaseConnectionConfig().environment,"development");
const tenantId=randomUUID();
try {
  await db.insert(tenantsTable).values({id:tenantId,name:"Discount privacy fixture",slug:`discount-${tenantId}`});
  const [tech]=await db.insert(usersTable).values({tenant_id:tenantId,name:"Fixture technician",role:"technician",email:`${randomUUID()}@example.invalid`}).returning();
  const [quote]=await db.insert(quotationsTable).values({tenant_id:tenantId,seq:1,ref:"QT-fixture",status:"approved",discount:"10"}).returning();
  const [job]=await db.insert(jobsTable).values({tenant_id:tenantId,seq:1,ref:"JC-fixture",type:"service_job",status:"on_hold",technician_id:tech.id,quotation_id:quote.id}).returning();
  const lines=await db.insert(quoteLineItemsTable).values([
    {quotation_id:quote.id,type:"labour",description:"Replace filter",qty:"1",unit_price:"100",line_total:"100"},
    {quotation_id:quote.id,type:"discount",description:"Manager discount",qty:"1",unit_price:"-20",line_total:"-20"},
    {quotation_id:quote.id,type:"discount",description:"Zero discount",qty:"1",unit_price:"0",line_total:"0"},
    {quotation_id:quote.id,type:"labour",description:"Legacy negative adjustment",qty:"1",unit_price:"-5",line_total:"-5"},
  ]).returning();
  await db.insert(jobPartsTable).values([
    {job_id:job.id,tenant_id:tenantId,description:"Filter",qty:"1",unit_price:"0",line_total:"0"},
    {job_id:job.id,tenant_id:tenantId,description:"Legacy part discount",qty:"1",unit_price:"-5",line_total:"-5"},
  ]);
  const [catalog]=await db.insert(catalogItemsTable).values({tenant_id:tenantId,type:"labour",name:"Negative catalog adjustment",unit_price:"-10"}).returning();
  const actor={id:tech.id,tenantId,role:"technician",name:tech.name};
  const app=express();app.use(express.json());app.use((req:any,_res,next)=>{
    req.user=actor;req.tenant={id:tenantId,slug:`discount-${tenantId}`};next();
  });app.use(router);
  const view=await request(app).get(`/jobs/${job.id}`).expect(200);
  assert.deepEqual(view.body.parts.map((p:any)=>p.description),["Filter"]);
  const choices=await request(app).get("/settings/catalog").expect(200);
  assert.ok(!choices.body.items.some((item:any)=>item.id===catalog.id));
  // Approval lock and explicit catalog checks prevent writes; no technician
  // update/delete endpoint is exposed for accounting lines.
  await request(app).post(`/jobs/${job.id}/parts`).send({catalog_item_id:catalog.id,description:catalog.name,qty:1}).expect(403);
  await request(app).delete(`/jobs/${job.id}/parts/${lines[1].id}`).expect(403);
  const tx=await pool.connect();
  try {
    const data=await contextAndDefaults(tx,actor,job);
    assert.deepEqual(data.defaults.tasks.map((t:any)=>t.description),["Replace filter"]);
    assert.deepEqual(data.defaults.parts.map((p:any)=>p.name),["Filter"]);
    assert.ok(!data.catalog.some((c:any)=>c.id===catalog.id));
    const badTask={id:randomUUID(),source_id:lines[1].id,description:lines[1].description,status:"not_completed" as const,reason:""};
    const body={...data.defaults,tasks:[...data.defaults.tasks,badTask]};
    // Existing drafts also lose discount checklist rows on read.
    const result=await envelope(tx,actor,{...job,assigned:true},{id:randomUUID(),body,context:data.context,status:"draft",technician_id:tech.id});
    assert.ok(!result.report.body.tasks.some((t:any)=>t.source_id===lines[1].id));
    await assert.rejects(validateReferences(tx,actor,{job_id:job.id,body},body),/Financial adjustments/);
    await assert.rejects(validateReferences(tx,actor,{job_id:job.id,body}, {...data.defaults,parts:[{...data.defaults.parts[0],catalog_id:catalog.id}]}),/Invalid catalog item/);
    // Finance records retain all discounts and values.
    const stored=await db.select().from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quotation_id,quote.id));
    assert.equal(stored.length,4);
    assert.equal(stored.find(l=>l.id===lines[1].id)?.line_total,"-20.00");
    assert.equal((await db.select().from(quotationsTable).where(eq(quotationsTable.id,quote.id)))[0].discount,"10.00");
  } finally {tx.release();}
  // Check the catalog guard independently of the approved-inspection lock.
  await db.update(quotationsTable).set({status:"draft"}).where(eq(quotationsTable.id,quote.id));
  await request(app).post(`/jobs/${job.id}/parts`).send({catalog_item_id:catalog.id,description:catalog.name,qty:1}).expect(403);
  console.log("PASS discounts hidden from technician jobs, report defaults, existing drafts and catalog; financial references blocked; quotation accounting preserved");
} finally {
  await db.delete(tenantsTable).where(eq(tenantsTable.id,tenantId));
  await pool.end();
}
