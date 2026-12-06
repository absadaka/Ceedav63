import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { developmentConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";

const fixture = vi.hoisted(() => ({
  client: null as any, realPool: null as any,
  remove: vi.fn(), confirm: vi.fn(), reserve: vi.fn(),
  afterScan: null as null | (() => Promise<void>),
}));
vi.mock("@workspace/db", async importOriginal => {
  const actual = await importOriginal<any>();
  fixture.realPool = actual.pool;
  const query = async (sql:string, values?:any[]) => {
    const result = await fixture.client.query(sql,values);
    if(sql.startsWith("SELECT id FROM job_report_assets") && fixture.afterScan) {
      const hook = fixture.afterScan;
      fixture.afterScan = null;
      await hook();
    }
    return result;
  };
  return {...actual,pool:{connect:async()=>({query,release(){}}),query}};
});
vi.mock("./reportEvidence.js", () => ({
  deleteUnconfirmedEvidence:fixture.remove, confirmEvidence:fixture.confirm,
  reserveEvidence:fixture.reserve, evidenceBytes:vi.fn(), reportImages:vi.fn(),
}));
vi.mock("./completionReports.js", async importOriginal => {
  const actual = await importOriginal<any>();
  return {...actual,loadReport:async()=>({job:{},report:{status:"draft"}}),requireEdit:()=>{}};
});
import { cleanupTenantReportEvidence, runReportEvidenceCleanup, startReportEvidenceCleanupWorker } from "./reportEvidenceCleanup.js";
import reports from "../routes/completionReports.js";

const tenant=randomUUID(),otherTenant=randomUUID(),report=randomUUID(),user=randomUUID();
const app=express();
app.use(express.json());
app.use((req:any,_res,next)=>{
  req.user={id:user,tenantId:tenant,role:"owner",name:"Fixture"};
  next();
});
app.use("/reports",reports);
async function asset(options:{confirmed?:boolean; age?:string; tenant?:string}={}) {
  const id=randomUUID(),path=`/objects/uploads/${randomUUID()}`;
  await fixture.client.query(`INSERT INTO job_report_assets
    (id,tenant_id,report_id,uploader_id,object_path,content_type,size,confirmed,created_at)
    VALUES($1,$2,$3,$4,$5,'image/png',3,$6,now()-$7::interval)`,
    [id,options.tenant??tenant,report,user,path,options.confirmed??false,options.age??"25 hours"]);
  return {id,path};
}
async function ids() {
  return (await fixture.client.query("SELECT id FROM job_report_assets ORDER BY id")).rows.map((r:any)=>r.id);
}
async function seed(count:number,confirmed=false,age="25 hours") {
  await fixture.client.query(`INSERT INTO job_report_assets
    (id,tenant_id,report_id,uploader_id,object_path,content_type,size,confirmed,created_at)
    SELECT gen_random_uuid(),$1,$2,$3,'/objects/uploads/'||gen_random_uuid(),'image/png',3,$4,now()-$5::interval
    FROM generate_series(1,$6::int)`,[tenant,report,user,confirmed,age,count]);
}
beforeAll(async()=>{
  developmentConnectionConfig();
  fixture.client=await fixture.realPool.connect();
  // Real PostgreSQL predicates/transactions; private temporary fixture table,
  // not a sweep of the shared development database and never cloud deletes.
  await fixture.client.query(`CREATE TEMP TABLE job_report_assets (
    id uuid PRIMARY KEY,tenant_id uuid,report_id uuid,uploader_id uuid,object_path text,
    content_type text,size integer,confirmed boolean DEFAULT false,created_at timestamptz DEFAULT now())`);
},30_000);
beforeEach(async()=>{
  await fixture.client.query("TRUNCATE pg_temp.job_report_assets");
  fixture.remove.mockReset().mockResolvedValue(undefined);
  fixture.confirm.mockReset();
  fixture.reserve.mockReset().mockImplementation(async()=>({
    uploadURL:"https://example.invalid/fixture",objectPath:`/objects/uploads/${randomUUID()}`,
  }));
  fixture.afterScan=null;
});
afterAll(async()=>{
  if(fixture.client) {
    await fixture.client.query("DROP TABLE IF EXISTS pg_temp.job_report_assets");
    fixture.client.release();
  }
  await fixture.realPool.end();
});

describe.sequential("abandoned report evidence cleanup",()=>{
  it("deletes only stale unconfirmed fixtures and is idempotent",async()=>{
    const stale=await asset(), confirmed=await asset({confirmed:true,age:"2 years"});
    const recent=await asset({age:"23 hours"}),foreign=await asset({tenant:otherTenant});
    expect(await cleanupTenantReportEvidence(tenant)).toEqual({deleted:1,failed:0});
    expect(fixture.remove).toHaveBeenCalledExactlyOnceWith(stale.path);
    expect((await ids()).sort()).toEqual([confirmed.id,recent.id,foreign.id].sort());
    expect(await cleanupTenantReportEvidence(tenant)).toEqual({deleted:0,failed:0});
    expect(fixture.remove).toHaveBeenCalledTimes(1);
  });
  it("retains failed deletions for retry without blocking other candidates",async()=>{
    const failed=await asset(),healthy=await asset();
    fixture.remove.mockImplementation(async(path:string)=>{
      if(path===failed.path) throw new Error("Storage unavailable");
    });
    expect(await cleanupTenantReportEvidence(tenant)).toEqual({deleted:1,failed:1});
    expect(await ids()).toEqual([failed.id]);
    expect(await ids()).not.toContain(healthy.id);
    fixture.remove.mockResolvedValue(undefined);
    expect(await cleanupTenantReportEvidence(tenant)).toEqual({deleted:1,failed:0});
  });
  it("rechecks confirmation after the candidate scan",async()=>{
    const saved=await asset();
    fixture.afterScan=async()=>{
      await fixture.client.query("UPDATE job_report_assets SET confirmed=true WHERE id=$1",[saved.id]);
    };
    expect(await cleanupTenantReportEvidence(tenant)).toEqual({deleted:0,failed:0});
    expect(fixture.remove).not.toHaveBeenCalled();
    expect(await ids()).toEqual([saved.id]);
  });
  it("bounds a tenant pass and drains remaining reservations on retry",async()=>{
    await seed(27);
    expect(await cleanupTenantReportEvidence(tenant)).toEqual({deleted:25,failed:0});
    expect(await cleanupTenantReportEvidence(tenant)).toEqual({deleted:2,failed:0});
  },60_000);
  it("never starts destructive automation in preview, even with NODE_ENV=production",async()=>{
    vi.stubEnv("REPLIT_DEPLOYMENT","");
    vi.stubEnv("NODE_ENV","production");
    try {
      const stale=await asset();
      startReportEvidenceCleanupWorker();
      await runReportEvidenceCleanup();
      expect(await ids()).toEqual([stale.id]);
      expect(fixture.remove).not.toHaveBeenCalled();
    } finally { vi.unstubAllEnvs(); }
  });
  it("frees the upload cap even when expired reservations await cleanup",async()=>{
    await seed(80);
    await request(app).post(`/reports/${report}/upload`)
      .send({name:"photo.png",size:3,contentType:"image/png"}).expect(200);
    expect(fixture.reserve).toHaveBeenCalledTimes(1);
  });
  it.each([false,true])("still counts all active evidence toward the cap (confirmed=%s)",async confirmed=>{
    await seed(80,confirmed,confirmed?"2 years":"1 hour");
    await request(app).post(`/reports/${report}/upload`)
      .send({name:"photo.png",size:3,contentType:"image/png"}).expect(400);
    expect(fixture.reserve).not.toHaveBeenCalled();
  });
  it("rejects expired confirmation but preserves confirmed retries regardless of age",async()=>{
    const expired=await asset(),saved=await asset({confirmed:true,age:"2 years"});
    const response=await request(app).post(`/reports/${report}/assets/${expired.id}/confirm`).expect(409);
    expect(response.body.error).toContain("expired");
    await request(app).post(`/reports/${report}/assets/${saved.id}/confirm`).expect(200);
    expect(fixture.confirm).not.toHaveBeenCalled();
    expect((await ids()).sort()).toEqual([expired.id,saved.id].sort());
  });
});
