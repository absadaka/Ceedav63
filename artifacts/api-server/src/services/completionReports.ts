import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import { drizzle } from "drizzle-orm/node-postgres";
import { updateWorkTimer } from "../lib/workTimer.js";
import { parseCheckIn } from "../lib/jobCheckIn.js";
import { quotationItemsMatch } from "./quotationRevision.js";
import { inspectionNames, customerReportText, submissionErrors, expressReportBody, type ReportBody } from "../lib/completionReportSchema.js";

export type Actor = {id:string;tenantId:string;role:string;name:string};
export const managerRoles=["owner","admin","service_advisor"];
export function deny(message:string,status=403):never {throw Object.assign(new Error(message),{status});}
export async function reportTransaction<T>(actor:Actor, run:(tx:any)=>Promise<T>):Promise<T> {
  if(!actor?.id || !actor.tenantId) deny("Sign in to access reports.",401);
  if(![...managerRoles,"technician"].includes(actor.role)) deny("Your role cannot access completion reports.");
  const tx=await pool.connect();
  try {
    await tx.query("BEGIN");
    await tx.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);
    const result=await run(tx);
    await tx.query("COMMIT");return result;
  } catch(error){await tx.query("ROLLBACK");throw error;} finally{tx.release();}
}
export async function authorizedJob(tx:any,actor:Actor,jobId:string) {
  const {rows:[job]}=await tx.query(`SELECT j.*,
    EXISTS(SELECT 1 FROM job_assignments a WHERE a.tenant_id=j.tenant_id AND a.job_id=j.id AND a.technician_id=$3 AND a.released_at IS NULL) AS extra_assigned,
    EXISTS(SELECT 1 FROM job_status_history h WHERE h.tenant_id=j.tenant_id AND h.job_id=j.id AND h.changed_by=$3 AND h.to_status='completed') AS completed_by_actor
    FROM jobs j WHERE j.tenant_id=$1 AND j.id=$2 FOR UPDATE OF j`,[actor.tenantId,jobId,actor.id]);
  if(!job) deny("Job not found.",404);
  job.assigned=job.technician_id===actor.id || job.extra_assigned;
  if(actor.role==="technician" && !job.assigned && !job.completed_by_actor) deny("This job is not assigned to you or in your completed history.",403);
  return job;
}
export async function loadReport(tx:any,actor:Actor,reportId:string) {
  const {rows:[link]}=await tx.query("SELECT job_id FROM job_reports WHERE tenant_id=$1 AND id=$2",[actor.tenantId,reportId]);
  if(!link) deny("Report not found.",404);
  const job=await authorizedJob(tx,actor,link.job_id);
  const {rows:[report]}=await tx.query("SELECT * FROM job_reports WHERE tenant_id=$1 AND id=$2 FOR UPDATE",[actor.tenantId,reportId]);
  if(actor.role==="technician" && report.technician_id!==actor.id) deny("This report belongs to another technician.",403);
  report.body=await withoutFinancialItems(tx,actor,job,report.body);
  await syncExpressInspectionItems(tx,actor,job,report);
  report.body=expressReportBody(report.body,job.type);
  return {job,report};
}
/** Remove accidentally seeded financial lines from existing checklists, not accounting records. */
async function financialSourceIds(tx:any,actor:Actor,jobId:string) {
  const {rows}=await tx.query(`SELECT l.id FROM quote_line_items l JOIN jobs j ON j.quotation_id=l.quotation_id
    WHERE j.tenant_id=$1 AND j.id=$2 AND (l.type='discount' OR l.line_total<0 OR l.unit_price<0 OR l.qty<=0)
    UNION SELECT p.id FROM job_parts p LEFT JOIN catalog_items c ON c.id=p.catalog_item_id AND c.tenant_id=p.tenant_id
    WHERE p.tenant_id=$1 AND p.job_id=$2 AND (p.line_total<0 OR p.unit_price<0 OR p.qty<=0 OR c.type::text='discount')`,
    [actor.tenantId,jobId]);
  return new Set(rows.map((row:any)=>row.id));
}
async function withoutFinancialItems(tx:any,actor:Actor,job:any,body:ReportBody) {
  const excluded=await financialSourceIds(tx,actor,job.id);
  return {...body,tasks:body.tasks.filter(row=>!row.source_id||!excluded.has(row.source_id)),
    parts:body.parts.filter(row=>!row.source_id||!excluded.has(row.source_id))};
}
function technicianReportStageEditable(report:any,job:any) {
  // A manager's explicit correction request authorizes the assigned report
  // technician to correct their submission without rewinding the job/timer.
  return ["waiting","on_hold","qc","in_progress"].includes(job.status)
    || job.status==="completed" && report.status==="rejected";
}
export function requireEdit(actor:Actor,report:any,job?:any) {
  if(actor.role==="technician" && job && !job.assigned) deny("This report is read-only. The job is no longer assigned to you.");
  if(!["draft","rejected"].includes(report.status)) deny("This report is locked. Request corrections or create an amendment.",409);
  if(actor.role==="technician" && report.technician_id!==actor.id) deny("Only the report's technician can edit this draft.");
  if(actor.role==="technician" && job && !technicianReportStageEditable(report,job)) deny("This report is read-only. The job must be in an actionable stage or have requested corrections.");
}
export function revisionMatches(report:any,revision:number) {
  if(report.revision!==revision) deny("This report changed in another session. Reload before saving.",409);
}
export async function contextAndDefaults(tx:any,actor:Actor,job:any) {
  const {rows:[detail]}=await tx.query(`SELECT c.id AS client_id,c.name AS customer_name,v.id AS vehicle_id,v.make,v.model,v.year,v.plate,v.vin,t.name AS workshop_name,u.name AS technician_name
    FROM tenants t LEFT JOIN clients c ON c.id=$2 AND c.tenant_id=t.id LEFT JOIN vehicles v ON v.id=$3 AND v.tenant_id=t.id
    LEFT JOIN users u ON u.id=$4 AND u.tenant_id=t.id WHERE t.id=$1`,
    [actor.tenantId,job.client_id,job.vehicle_id,actor.role==="technician"?actor.id:job.technician_id]);
  const context={job_id:job.id,job_ref:job.ref,job_type:job.type,job_status:job.status,client_id:detail.client_id,
    vehicle_id:detail.vehicle_id,vehicle_make:detail.make??"",vehicle:[detail.make,detail.model,detail.year].filter(Boolean).join(" "),
    vin:detail.vin??"",plate:detail.plate??"",customer_name:detail.customer_name??"",
    workshop_name:detail.workshop_name,technician_name:detail.technician_name??actor.name};
  const {rows:lines}=await tx.query(`SELECT l.id,l.description,l.type,l.qty,l.catalog_item_id FROM quote_line_items l
    JOIN quotations q ON q.id=l.quotation_id WHERE q.tenant_id=$1 AND q.id=$2 AND q.status='approved'
    AND l.type <> 'discount' AND l.line_total >= 0 AND l.unit_price >= 0 AND l.qty > 0 ORDER BY l.sort_order`,
    [actor.tenantId,job.quotation_id]);
  const {rows:parts}=await tx.query(`SELECT p.id,p.description,p.qty,p.catalog_item_id,c.type FROM job_parts p
    LEFT JOIN catalog_items c ON c.id=p.catalog_item_id AND c.tenant_id=p.tenant_id
    WHERE p.tenant_id=$1 AND p.job_id=$2 AND p.line_total >= 0 AND p.unit_price >= 0 AND p.qty > 0
    AND COALESCE(c.type::text,'') <> 'discount' ORDER BY p.sort_order`,[actor.tenantId,job.id]);
  const {rows:catalog}=await tx.query("SELECT id,name,type FROM catalog_items WHERE tenant_id=$1 AND is_active=true AND type::text <> 'discount' AND unit_price >= 0 ORDER BY name LIMIT 1000",[actor.tenantId]);
  const tasks=(lines.length?lines.filter((l:any)=>!["part","consumable"].includes(l.type)):parts.filter((p:any)=>p.type!=="part"))
    .map((l:any)=>({id:randomUUID(),source_id:l.id,description:l.description,status:job.type==="express_job"?"completed":"not_completed",reason:""}));
  const defaults:ReportBody={tasks,parts:parts.filter((p:any)=>p.type!=="service"&&p.type!=="labour").map((p:any)=>({
    id:randomUUID(),source_id:p.id,catalog_id:p.catalog_item_id,name:p.description,quantity:Number(p.qty),unit:"",status:job.type==="express_job"?"installed":"not_installed",
  })),inspections:job.type==="express_job"?[]:inspectionNames.map(name=>({id:randomUUID(),name,status:"not_inspected",reading:null,unit:"",comments:""})),
  findings:[],photos:[],comments:""};
  return {context,defaults:expressReportBody(defaults,job.type),catalog};
}

/** Append new source items only. Never reset recorded work, custom rows or locked versions. */
export function mergeExpressInspectionItems(body:ReportBody,defaults:ReportBody) {
  const tasks=new Set(body.tasks.flatMap(row=>row.source_id?[row.source_id]:[]));
  const parts=new Set(body.parts.flatMap(row=>row.source_id?[row.source_id]:[]));
  const addedTasks=defaults.tasks.filter(row=>row.source_id&&!tasks.has(row.source_id));
  const addedParts=defaults.parts.filter(row=>row.source_id&&!parts.has(row.source_id));
  return {body:{...body,tasks:[...body.tasks,...addedTasks],parts:[...body.parts,...addedParts]},
    added:addedTasks.length+addedParts.length};
}
async function syncExpressInspectionItems(tx:any,actor:Actor,job:any,report:any,defaults?:ReportBody) {
  if(job.type!=="express_job"||!["draft","rejected"].includes(report.status)) return;
  const seed=defaults??(await contextAndDefaults(tx,actor,job)).defaults;
  const merged=mergeExpressInspectionItems(report.body,seed);
  if(!merged.added) return;
  if(merged.body.tasks.length>100||merged.body.parts.length>100) deny("This report has reached its item limit. Review the report before adding more inspection items.",409);
  report.body=expressReportBody(merged.body,job.type);
  report.revision++;
  await tx.query("UPDATE job_reports SET body=$3,revision=$4,updated_at=now() WHERE tenant_id=$1 AND id=$2",
    [actor.tenantId,report.id,JSON.stringify(report.body),report.revision]);
  await persistChildren(tx,actor,report,report.body);
  await history(tx,actor,report,"inspection_items_synced");
}
export async function history(tx:any,actor:Actor,report:any,action:string,reason="") {
  await tx.query(`INSERT INTO job_report_history(tenant_id,report_id,version,revision,action,actor_id,actor_name,reason,snapshot)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[actor.tenantId,report.id,report.version,report.revision,action,actor.id,actor.name,reason,JSON.stringify(report)]);
}
export async function persistChildren(tx:any,actor:Actor,report:any,body:ReportBody) {
  for(const [key,table] of Object.entries({tasks:"job_report_tasks",parts:"job_report_materials",inspections:"job_report_inspections",findings:"job_report_findings",photos:"job_report_photos"})) {
    await tx.query(`DELETE FROM ${table} WHERE tenant_id=$1 AND report_id=$2`,[actor.tenantId,report.id]);
    await tx.query(`INSERT INTO ${table}(id,tenant_id,report_id,data)
      SELECT (entry->>'id')::uuid,$1::uuid,$2::uuid,entry FROM jsonb_array_elements($3::jsonb) AS entry`,
      [actor.tenantId,report.id,JSON.stringify(body[key as keyof ReportBody])]);
  }
}
export async function validateReferences(tx:any,actor:Actor,report:any,body:ReportBody) {
  for(const collection of [body.tasks,body.parts,body.inspections,body.findings,body.photos])
    if(new Set(collection.map(row=>row.id)).size!==collection.length) deny("Duplicate item identifiers.",400);
  const ids=body.photos.map(p=>p.asset_id);
  // A retried upload must never attach the same evidence twice.
  if(new Set(ids).size!==ids.length) deny("The same photo is attached more than once.",400);
  if(ids.length) {
    const {rows}=await tx.query("SELECT id,content_type FROM job_report_assets WHERE tenant_id=$1 AND report_id=$2 AND confirmed=true AND id=ANY($3::uuid[])",[actor.tenantId,report.id,ids]);
    if(ids.some(id=>!rows.some((r:any)=>r.id===id))) deny("Evidence must be uploaded and confirmed for this report.",400);
    if(body.photos.some(p=>!rows.find((r:any)=>r.id===p.asset_id)?.content_type.startsWith("image/"))) deny("Evidence type does not match.",400);
  }
  const related=new Set([...body.tasks,...body.inspections,...body.findings].map(r=>r.id));
  if(body.photos.some(p=>p.related_id&&!related.has(p.related_id))) deny("A photo links to a removed task or finding.",400);
  const sourceIds=[...body.tasks,...body.parts].flatMap(row=>row.source_id?[row.source_id]:[]);
  if(sourceIds.length){
    const excluded=await financialSourceIds(tx,actor,report.job_id);
    if(sourceIds.some(id=>excluded.has(id))) deny("Financial adjustments cannot be included in a work report.",400);
    const {rows}=await tx.query(`SELECT p.id FROM job_parts p WHERE p.tenant_id=$1 AND p.job_id=$2 AND p.id=ANY($3::uuid[])
      AND p.line_total >= 0 AND p.unit_price >= 0 AND p.qty > 0
      AND NOT EXISTS (SELECT 1 FROM catalog_items c WHERE c.id=p.catalog_item_id AND c.tenant_id=p.tenant_id AND c.type::text='discount')
      UNION SELECT l.id FROM quote_line_items l JOIN jobs j ON j.quotation_id=l.quotation_id
      WHERE j.tenant_id=$1 AND j.id=$2 AND l.id=ANY($3::uuid[])
      AND l.type <> 'discount' AND l.line_total >= 0 AND l.unit_price >= 0 AND l.qty > 0`,[actor.tenantId,report.job_id,sourceIds]);
    // Preserve valid source IDs from the original draft if job items were later removed.
    const original=new Set([...report.body.tasks,...report.body.parts].flatMap((row:any)=>row.source_id?[row.source_id]:[]));
    if(sourceIds.some(id=>!original.has(id)&&!rows.some((row:any)=>row.id===id))) deny("A source item does not belong to this job.",400);
  }
  const catalogs=body.parts.flatMap(p=>p.catalog_id?[p.catalog_id]:[]);
  if(catalogs.length){
    const {rows}=await tx.query("SELECT id FROM catalog_items WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND type::text <> 'discount' AND unit_price >= 0",[actor.tenantId,catalogs]);
    if(catalogs.some(id=>!rows.some((r:any)=>r.id===id))) deny("Invalid catalog item.",400);
  }
}
export async function envelope(tx:any,actor:Actor,job:any,report:any) {
  const base=await contextAndDefaults(tx,actor,job);
  const manager=managerRoles.includes(actor.role);
  const archived=job.type==="quick_repair";
  const canCreate=!archived&&(job.assigned||manager);
  if(!report) return {...base,report:null,can_create:canCreate};
  await syncExpressInspectionItems(tx,actor,job,report,base.defaults);
  report={...report,body:await withoutFinancialItems(tx,actor,job,report.body)};
  report.body=expressReportBody(report.body,job.type);
  const {rows:events}=await tx.query("SELECT id,action,actor_name,reason,created_at,version FROM job_report_history WHERE tenant_id=$1 AND report_id=$2 ORDER BY created_at DESC",[actor.tenantId,report.id]);
  const result={...base,context:{...report.context,job_status:job.status},report,history:events,can_create:false,
    can_edit:["draft","rejected"].includes(report.status)&&(manager||report.technician_id===actor.id && job.assigned && technicianReportStageEditable(report,job)),
    can_submit:["draft","rejected"].includes(report.status)&&(manager||report.technician_id===actor.id && job.assigned && technicianReportStageEditable(report,job))&&(["in_progress","completed","invoiced","paid","delivered"].includes(job.status)||job.type==="express_job"&&["waiting","on_hold"].includes(job.status)),
    can_review:manager&&report.status==="submitted",can_amend:manager&&report.status==="approved",can_share:manager&&report.status==="approved"};
  if(archived) return {...result,can_edit:false,can_submit:false,can_review:false,can_amend:false,can_share:false};
  return result;
}
export async function reportAction(tx:any,actor:Actor,report:any,job:any,input:{revision:number;action:string;reason:string}) {
  revisionMatches(report,input.revision);
  const {action,reason}=input,manager=managerRoles.includes(actor.role);
  if(action==="submit") {
    requireEdit(actor,report,job);
    if(job.type==="express_job") {
      const {rows:[intake]}=await tx.query("SELECT note FROM job_notes WHERE tenant_id=$1 AND job_id=$2 AND type='check_in' LIMIT 1",[actor.tenantId,job.id]);
      if(!parseCheckIn(intake?.note)) deny("Complete vehicle check-in before completing this Express job.",409);
      if(!report.body.comments.trim()) deny("Add a final comment before completing the Express job.",400);
    }
    const errors=submissionErrors(report.body);
    if(errors.length) deny(errors.join(" "),400);
    await validateReferences(tx,actor,report,report.body);
    if(!["in_progress","completed","invoiced","paid","delivered"].includes(job.status)&&!(job.type==="express_job"&&["waiting","on_hold"].includes(job.status))) deny("Start work before submitting a completion report.",409);
    if(job.status==="in_progress"||job.type==="express_job"&&["waiting","on_hold"].includes(job.status)) {
      if(job.type!=="express_job"&&(job.type!=="quick_repair"||job.quotation_id)) {
        const {rows:[quote]}=await tx.query("SELECT * FROM quotations WHERE tenant_id=$1 AND id=$2 FOR UPDATE",[actor.tenantId,job.quotation_id]);
        if(quote?.status!=="approved") deny("Customer approval is required before completing work.",409);
        const {rows:parts}=await tx.query("SELECT * FROM job_parts WHERE tenant_id=$1 AND job_id=$2",[actor.tenantId,job.id]);
        const {rows:lines}=await tx.query("SELECT * FROM quote_line_items WHERE quotation_id=$1",[quote.id]);
        if(!quotationItemsMatch(parts,lines)) deny("The inspection changed. Obtain fresh approval before completing work.",409);
      }
      const now=new Date();
      await updateWorkTimer(drizzle(tx),job,"completed",actor.id,now);
      await tx.query("UPDATE jobs SET status='completed',completed_at=$3,updated_at=$3,updated_by=$4 WHERE tenant_id=$1 AND id=$2",[actor.tenantId,job.id,now,actor.id]);
      await tx.query(`INSERT INTO job_status_history(tenant_id,job_id,from_status,to_status,changed_by,note) VALUES($1,$2,$3,'completed',$4,$5)`,
        [actor.tenantId,job.id,job.status,actor.id,`${actor.name} submitted completion report v${report.version}. Awaiting review.`]);
      job.status="completed";
    }
    report.status="submitted";
    report.submitted_at=new Date();
  } else {
    if(!manager) deny("Only a Service Advisor, Admin or Owner can review reports.");
    if(action==="amend") {
      if(report.status!=="approved") deny("Only approved reports can be amended.",409);
      if(!reason) deny("Explain why the approved report needs amendment.",400);
      report.status="draft"; report.version++; report.approved_at=null;
    } else {
      if(report.status!=="submitted") deny("Only submitted reports can be reviewed.",409);
      if(action==="reject"&&!reason) deny("Describe the corrections required.",400);
      report.status=action==="approve"?"approved":"rejected";
      if(action==="approve") {
        report.approved_at=new Date();
        const content=customerReportText(report.body);
        if(report.report_note_id) await tx.query("UPDATE job_notes SET note=$3 WHERE tenant_id=$1 AND id=$2",[actor.tenantId,report.report_note_id,content]);
        else {
          const {rows:[note]}=await tx.query("INSERT INTO job_notes(tenant_id,job_id,type,note,created_by) VALUES($1,$2,'report',$3,$4) RETURNING id",[actor.tenantId,job.id,content,report.technician_id]);
          report.report_note_id=note.id;
        }
      }
    }
  }
  report.revision++;
  await tx.query(`UPDATE job_reports SET status=$3,version=$4,revision=$5,submitted_at=$6,approved_at=$7,report_note_id=$8,updated_at=now() WHERE tenant_id=$1 AND id=$2`,
    [actor.tenantId,report.id,report.status,report.version,report.revision,report.submitted_at,report.approved_at,report.report_note_id]);
  await history(tx,actor,report,action,reason);
  return report;
}
