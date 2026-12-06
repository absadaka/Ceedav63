import { Router } from "express";
import { requireExpressCompletion } from "../lib/expressCompletion.js";
import { and, eq, inArray, desc, isNull, or, ne, count, ilike, sql } from "drizzle-orm";
import { z } from "zod";
import { db, jobsTable, clientsTable, vehiclesTable, jobPartsTable, jobAssignmentsTable, usersTable,
  jobNotesTable, jobStatusHistoryTable, quotationsTable, quoteLineItemsTable, catalogItemsTable } from "@workspace/db";
import type { AuthRequest } from "../middleware/requireTenant.js";
import { TECHNICIAN_STATUSES, technicianStage, technicianCanTransition, selectFields, SAFE_JOB_FIELDS } from "../lib/technicianPolicy.js";
import { assignedTo, completedBy, activeTechnicianStage } from "../lib/technicianScope.js";
import { quotationItemsMatch, withJobQuoteRevision } from "../services/quotationRevision.js";
import { getWorkDispatch } from "../lib/workDispatch.js";
import { notifyCustomerEvent } from "../services/customerEmails.js";
import { logger } from "../lib/logger.js";
import { jobTimeLogsTable } from "@workspace/db";
import { updateWorkTimer, isInspectionLog, openInspectionLog, startInspectionTimer, closeTimeLog } from "../lib/workTimer.js";
import { parseCheckIn } from "../lib/jobCheckIn.js";
import { ensureInspectionQuotation } from "../services/jobQuotation.js";
import { retryOnSeqConflict } from "../lib/seqInsert.js";
import { hasManualInspection } from "../lib/inspectionWorkflow.js";
import { latestInspectionSummary, saveInspectionSummary } from "../services/inspectionSummary.js";
import { technicianJobSignals } from "../services/technicianJobSignals.js";
import { ListTechnicianAlertsResponse, ReadTechnicianAlertBody } from "@workspace/api-zod";

const router = Router();
const idSchema = z.string().uuid();
const noteBody = z.object({ note: z.string().trim().min(1).max(5000) }).strict();
const itemBody = z.object({
  description: z.string().trim().min(1).max(500), part_number: z.string().max(100).nullable().optional(),
  qty: z.coerce.number().positive().max(99999), catalog_item_id: z.string().uuid().optional(),
}).strict();
function fail(message: string, status = 403): never { throw Object.assign(new Error(message), {status}); }
async function lockedJob(tx: any, tenantId: string, id: string, userId: string) {
  const [job] = await tx.select().from(jobsTable).where(and(eq(jobsTable.id,id),eq(jobsTable.tenant_id,tenantId))).for("update");
  if (!job) fail("This job is not assigned to you.",403);
  if (job.type === "service_job" && job.status === "on_hold" && await hasManualInspection(tx, job))
    fail("An Admin or Owner has taken over this inspection. It is read-only until estimation.", 409);
  const assignments = await tx.select({id:jobAssignmentsTable.id}).from(jobAssignmentsTable).where(and(
    eq(jobAssignmentsTable.job_id,id),eq(jobAssignmentsTable.tenant_id,tenantId),
    eq(jobAssignmentsTable.technician_id,userId),isNull(jobAssignmentsTable.released_at),
  )).for("update");
  if(job.technician_id!==userId && !assignments.length) fail("This job is not assigned to you.",403);
  if (!(TECHNICIAN_STATUSES.includes(job.status as any) || job.type==="quick_repair" && ["new","waiting"].includes(job.status))) fail("This job is read-only and is not available for technician changes.",403);
  if(job.type==="express_job") {
    const [intake]=await tx.select({note:jobNotesTable.note}).from(jobNotesTable).where(and(
      eq(jobNotesTable.job_id,id),eq(jobNotesTable.tenant_id,tenantId),eq(jobNotesTable.type,"check_in"))).limit(1);
    if(!parseCheckIn(intake?.note)) fail("Ask an Admin or Owner to complete vehicle check-in first.",409);
  }
  const [quote] = job.quotation_id ? await tx.select().from(quotationsTable).where(and(eq(quotationsTable.id,job.quotation_id),eq(quotationsTable.tenant_id,tenantId))).for("update") : [];
  return {job,quote};
}
function editable(job: any, quote: any) {
  if (quote?.status === "approved" || quote?.approved_at) fail("Inspection is approved. Only an Admin or Owner can change it.");
  if (!["waiting","on_hold","qc"].includes(job.status) && !(job.type==="quick_repair" && job.status==="new")) fail("Return to Inspection before changing inspection details.");
}
const jobsSelect = {
  quotation_id: jobsTable.quotation_id,
  id:jobsTable.id,ref:jobsTable.ref,type:jobsTable.type,status:jobsTable.status,priority:jobsTable.priority,bay:jobsTable.bay,
  started_at:jobsTable.started_at,completed_at:jobsTable.completed_at,created_at:jobsTable.created_at,scheduled_date:jobsTable.scheduled_date,
  customer_concern:jobsTable.customer_concern,technician_note:jobsTable.technician_note,technician_id:jobsTable.technician_id,
  mileage_in:jobsTable.mileage_in,client_name:clientsTable.name,make:vehiclesTable.make,model:vehiclesTable.model,
  year:vehiclesTable.year,color:vehiclesTable.color,plate_number:vehiclesTable.plate,
};
router.get(["/jobs","/jobs/kanban"], async (req: AuthRequest,res) => {
  const tenantId=req.user!.tenantId, userId=req.user!.id;
  const input=z.object({view:z.enum(["active","history","archive"]).default("active"),
    page:z.coerce.number().int().min(1).default(1),limit:z.coerce.number().int().min(1).max(100).default(50),
     type:z.enum(["service_job","quick_repair","express_job"]).optional(),search:z.string().trim().max(200).default("")}).parse(req.query);
  const search=input.search ? `%${input.search}%` : undefined;
  const where=and(eq(jobsTable.tenant_id,tenantId),
    input.view==="archive"?and(eq(jobsTable.type,"quick_repair"),or(assignedTo(tenantId,userId),completedBy(tenantId,userId))):
      input.view==="history"?completedBy(tenantId,userId):and(activeTechnicianStage(),assignedTo(tenantId,userId),or(isNull(jobsTable.type),ne(jobsTable.type,"quick_repair"))),
     input.type==="quick_repair"?eq(jobsTable.type,"quick_repair"):input.type==="express_job"?eq(jobsTable.type,"express_job"):input.type==="service_job"?or(isNull(jobsTable.type),and(ne(jobsTable.type,"quick_repair"),ne(jobsTable.type,"express_job"))):undefined,
    search?or(ilike(jobsTable.ref,search),ilike(clientsTable.name,search),ilike(vehiclesTable.plate,search),ilike(vehiclesTable.make,search),ilike(vehiclesTable.model,search),ilike(jobsTable.customer_concern,search)):undefined);
  const [totals]=await db.select({total:count()}).from(jobsTable).leftJoin(clientsTable,and(eq(jobsTable.client_id,clientsTable.id),eq(clientsTable.tenant_id,tenantId)))
    .leftJoin(vehiclesTable,and(eq(jobsTable.vehicle_id,vehiclesTable.id),eq(vehiclesTable.tenant_id,tenantId))).where(where);
  const rows=await db.select(jobsSelect).from(jobsTable).leftJoin(clientsTable,and(eq(jobsTable.client_id,clientsTable.id),eq(clientsTable.tenant_id,tenantId)))
    .leftJoin(vehiclesTable,and(eq(jobsTable.vehicle_id,vehiclesTable.id),eq(vehiclesTable.tenant_id,tenantId)))
    .where(where).orderBy(desc(jobsTable.completed_at),desc(jobsTable.updated_at),desc(jobsTable.id))
    .limit(input.limit).offset((input.page-1)*input.limit);
  const signals = input.view === "active" ? await technicianJobSignals(tenantId, userId, rows) : new Map();
  const data=rows.map(row=>({...selectFields(row,SAFE_JOB_FIELDS),
    work_dispatched: signals.get(row.id)?.work_dispatched ?? false,
    technician_stage: signals.get(row.id)?.work_dispatched ? "approved" : technicianStage(row.status)}));
  res.json(req.path.endsWith("/kanban") ? {
    on_hold:data.filter(row=>row.technician_stage==="on_hold"),
    approved:data.filter(row=>row.technician_stage==="approved"),
    in_progress:data.filter(row=>row.technician_stage==="in_progress"),
  } : {data,total:totals.total,page:input.page,limit:input.limit});
});
async function currentTechnicianAlerts(tenantId: string, userId: string) {
  const rows = await db.select({
    id: jobsTable.id, ref: jobsTable.ref, type: jobsTable.type, status: jobsTable.status,
    quotation_id: jobsTable.quotation_id, created_at: jobsTable.created_at,
  }).from(jobsTable).where(and(eq(jobsTable.tenant_id, tenantId), activeTechnicianStage(),
    assignedTo(tenantId, userId), or(isNull(jobsTable.type), ne(jobsTable.type, "quick_repair"))));
  const signals = await technicianJobSignals(tenantId, userId, rows);
  return rows.flatMap(job => {
    const signal = signals.get(job.id)!;
    return [
      { ...signal.assignment_event, kind: "assigned" as const },
      ...(signal.dispatch_event ? [{ ...signal.dispatch_event, kind: "approved" as const }] : []),
    ].map(event => ({
      id: event.id, kind: event.kind, createdAt: event.at.toISOString(),
      jobId: job.id, jobRef: job.ref, jobType: job.type ?? "service_job",
    }));
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}
router.get("/technician-alerts", async (req: AuthRequest, res) => {
  res.set("Cache-Control", "no-store");
  const actor = req.user!;
  const [alerts, read] = await Promise.all([
    currentTechnicianAlerts(actor.tenantId, actor.id),
    db.select({ note: jobNotesTable.note }).from(jobNotesTable).where(and(
      eq(jobNotesTable.tenant_id, actor.tenantId), eq(jobNotesTable.created_by, actor.id),
      eq(jobNotesTable.type, "technician_alert_read"),
    )),
  ]);
  const seen = new Set(read.map(row => row.note));
  const data = alerts.map(alert => ({ ...alert, read: seen.has(alert.id) }));
  res.json(ListTechnicianAlertsResponse.parse({
    unread: data.filter(a => !a.read).length,
    alerts: data.sort((a, b) => Number(a.read) - Number(b.read)).slice(0, 100)
      .map(alert => ({ ...alert, createdAt: new Date(alert.createdAt) })),
  }));
});
router.post("/technician-alerts/read", async (req: AuthRequest, res) => {
  const input = ReadTechnicianAlertBody.safeParse(req.body);
  if (!input.success) { res.status(400).json({ error: "Invalid alert." }); return; }
  const actor = req.user!;
  const alert = (await currentTechnicianAlerts(actor.tenantId, actor.id)).find(a => a.id === input.data.id);
  if (!alert) { res.status(404).json({ error: "This alert is no longer assigned to you." }); return; }
  // Serialize receipts per job and user; retries never add duplicate receipts.
  await db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`technician-alert:${actor.id}:${alert.id}`}))`);
    const [existing] = await tx.select({ id: jobNotesTable.id }).from(jobNotesTable).where(and(
      eq(jobNotesTable.tenant_id, actor.tenantId), eq(jobNotesTable.job_id, alert.jobId),
      eq(jobNotesTable.created_by, actor.id), eq(jobNotesTable.type, "technician_alert_read"), eq(jobNotesTable.note, alert.id),
    )).limit(1);
    if (!existing) await tx.insert(jobNotesTable).values({
      tenant_id: actor.tenantId, job_id: alert.jobId, created_by: actor.id, type: "technician_alert_read", note: alert.id,
    });
  });
  res.json({ ok: true });
});
router.get("/jobs/:id", async (req: AuthRequest,res) => {
  const id=idSchema.parse(req.params.id), tenantId=req.user!.tenantId;
  const [job]=await db.select(jobsSelect).from(jobsTable).leftJoin(clientsTable,and(eq(jobsTable.client_id,clientsTable.id),eq(clientsTable.tenant_id,tenantId)))
    .leftJoin(vehiclesTable,and(eq(jobsTable.vehicle_id,vehiclesTable.id),eq(vehiclesTable.tenant_id,tenantId)))
    .where(and(eq(jobsTable.id,id),eq(jobsTable.tenant_id,tenantId),
      or(and(activeTechnicianStage(),assignedTo(tenantId,req.user!.id)),completedBy(tenantId,req.user!.id),
        and(eq(jobsTable.type,"quick_repair"),assignedTo(tenantId,req.user!.id)))));
  if(!job) fail("This job is not assigned to you or in your completed history.",403);
  const [active]=await db.select({id:jobsTable.id}).from(jobsTable).where(and(eq(jobsTable.id,id),eq(jobsTable.tenant_id,tenantId),activeTechnicianStage(),assignedTo(tenantId,req.user!.id)));
  const [link]=await db.select({quotation_id:jobsTable.quotation_id}).from(jobsTable).where(and(eq(jobsTable.id,id),eq(jobsTable.tenant_id,tenantId)));
  const [quote]=link.quotation_id ? await db.select({ref:quotationsTable.ref,status:quotationsTable.status,approved_at:quotationsTable.approved_at}).from(quotationsTable)
    .where(and(eq(quotationsTable.id,link.quotation_id),eq(quotationsTable.tenant_id,tenantId))) : [];
  const parts=await db.select({id:jobPartsTable.id,description:jobPartsTable.description,part_number:jobPartsTable.part_number,qty:jobPartsTable.qty})
    .from(jobPartsTable).where(and(eq(jobPartsTable.job_id,id),eq(jobPartsTable.tenant_id,tenantId),
      sql`${jobPartsTable.unit_price} >= 0 AND ${jobPartsTable.line_total} >= 0 AND ${jobPartsTable.qty} > 0`,
      sql`NOT EXISTS (SELECT 1 FROM catalog_items c WHERE c.id=${jobPartsTable.catalog_item_id} AND c.tenant_id=${jobPartsTable.tenant_id} AND c.type::text='discount')`));
  const notes=await db.select({id:jobNotesTable.id,note:jobNotesTable.note,created_at:jobNotesTable.created_at})
    .from(jobNotesTable).where(and(eq(jobNotesTable.job_id,id),eq(jobNotesTable.tenant_id,tenantId),eq(jobNotesTable.type,"technician"))).orderBy(desc(jobNotesTable.created_at));
  const reports=await db.select({id:jobNotesTable.id,note:jobNotesTable.note,created_at:jobNotesTable.created_at,created_by_name:usersTable.name})
    .from(jobNotesTable).leftJoin(usersTable,and(eq(jobNotesTable.created_by,usersTable.id),eq(usersTable.tenant_id,tenantId)))
    .where(and(eq(jobNotesTable.job_id,id),eq(jobNotesTable.tenant_id,tenantId),eq(jobNotesTable.type,"report"))).orderBy(desc(jobNotesTable.created_at));
  const timeLogs=await db.select({id:jobTimeLogsTable.id,started_at:jobTimeLogsTable.started_at,ended_at:jobTimeLogsTable.ended_at,minutes:jobTimeLogsTable.minutes,notes:jobTimeLogsTable.notes})
    .from(jobTimeLogsTable).where(and(eq(jobTimeLogsTable.job_id,id),eq(jobTimeLogsTable.tenant_id,tenantId))).orderBy(desc(jobTimeLogsTable.started_at));
  const workDispatch = await getWorkDispatch(db, {...job, tenant_id: tenantId}, quote);
  const [intake]=job.type==="express_job" ? await db.select({note:jobNotesTable.note}).from(jobNotesTable).where(and(
    eq(jobNotesTable.job_id,id),eq(jobNotesTable.tenant_id,tenantId),eq(jobNotesTable.type,"check_in"))).limit(1) : [];
  const manualInspection = job.type === "service_job" && job.status === "on_hold" && await hasManualInspection(db, { id, tenant_id: tenantId });
  const inspectionSummary = await latestInspectionSummary(db, { id, tenant_id: tenantId });
  res.json({job:{...selectFields(job,SAFE_JOB_FIELDS),technician_stage:technicianStage(job.status)},inspection_manual: manualInspection,read_only:!active||job.type==="quick_repair"||manualInspection,
    inspectionSummary,
    check_in_complete:!!parseCheckIn(intake?.note),
    work_dispatched: !!workDispatch,
    inspection_locked:quote?.status==="approved" || !!quote?.approved_at,
    inspection_status:job.type==="quick_repair"?null:job.status==="qc"?"submitted":timeLogs.some(log=>!log.ended_at&&isInspectionLog(log))?"running":["waiting","on_hold"].includes(job.status)?"not_started":null,
     can_start:!["express_job","quick_repair"].includes(job.type??"") && !!active && quote?.status==="approved" && (job.status!=="qc" || !!workDispatch),
    parts,techNotes:notes,reportNotes:reports,timeLogs,totalMinutes:timeLogs.reduce((sum,log)=>sum+(log.minutes??0),0),photos:[],assignments:[],statusHistory:[]});
});
router.get("/settings/catalog",async(req:AuthRequest,res)=>{
  const items=await db.select({id:catalogItemsTable.id,name:catalogItemsTable.name,type:catalogItemsTable.type,sku:catalogItemsTable.sku})
    .from(catalogItemsTable).where(and(eq(catalogItemsTable.tenant_id,req.user!.tenantId),eq(catalogItemsTable.is_active,true),
      sql`${catalogItemsTable.type}::text <> 'discount'`,sql`${catalogItemsTable.unit_price} >= 0`)).limit(500);
  res.json({items:items.map(item=>({...item,is_active:true}))});
});
router.post("/jobs/:id/notes",async(req:AuthRequest,res)=>{
  const id=idSchema.parse(req.params.id), {note}=noteBody.parse(req.body);
  const result=await db.transaction(async tx=>{
    const {job,quote}=await lockedJob(tx,req.user!.tenantId,id,req.user!.id);editable(job,quote);
    const [row]=await tx.insert(jobNotesTable).values({job_id:id,tenant_id:req.user!.tenantId,type:"technician",note,created_by:req.user!.id}).returning({id:jobNotesTable.id,note:jobNotesTable.note,created_at:jobNotesTable.created_at});
    return row;
  });
  res.status(201).json({note:result});
});
router.post("/jobs/:id/parts",async(req:AuthRequest,res)=>{
  const id=idSchema.parse(req.params.id), input=itemBody.parse(req.body), tenantId=req.user!.tenantId;
  const [accessible]=await db.select({id:jobsTable.id}).from(jobsTable).where(and(eq(jobsTable.id,id),eq(jobsTable.tenant_id,tenantId),assignedTo(tenantId,req.user!.id),activeTechnicianStage()));
  if(!accessible) fail("This job is not assigned to you.",403);
  const part=await withJobQuoteRevision(id,tenantId,req.user!.id,async tx=>{
    const {job,quote}=await lockedJob(tx,tenantId,id,req.user!.id);editable(job,quote);
    let price="0", description=input.description, partNumber=input.part_number;
    let lineType: "part" | "labour" = "part";
    if(input.catalog_item_id) {
      const [catalog]=await tx.select().from(catalogItemsTable).where(and(eq(catalogItemsTable.id,input.catalog_item_id),eq(catalogItemsTable.tenant_id,tenantId),eq(catalogItemsTable.is_active,true)));
      if(!catalog) fail("Catalog item not found.",404);
      if(String(catalog.type)==="discount" || Number(catalog.unit_price)<0) fail("Financial adjustments are not available to technicians.");
      price=catalog.unit_price;description=catalog.name;partNumber=catalog.sku;
      lineType=catalog.type==="part"?"part":"labour";
    }
    const [row]=await tx.insert(jobPartsTable).values({tenant_id:tenantId,job_id:id,description,part_number:partNumber,
      qty:String(input.qty),unit_price:price,line_total:(Number(price)*input.qty).toFixed(2),added_by:req.user!.id}).returning();
    if(job.quotation_id) await tx.insert(quoteLineItemsTable).values({
      quotation_id:job.quotation_id,type:lineType,description,part_number:partNumber,
      qty:String(input.qty),unit_price:price,line_total:(Number(price)*input.qty).toFixed(2),
    });
    return selectFields(row,["id","description","part_number","qty"]);
  });
  res.status(201).json({part});
});
router.post("/jobs/:id/status",async(req:AuthRequest,res)=>{
  const id=idSchema.parse(req.params.id), tenantId=req.user!.tenantId;
  const input=z.object({status:z.enum(["on_hold","in_progress","completed"]),reason:z.string().trim().max(1000).optional(),
    note:z.string().trim().max(2000).optional(),
    confirmed:z.boolean().optional(),expected_status:z.string().optional()}).strict().parse(req.body);
  const job=await db.transaction(async tx=>{
    const {job,quote}=await lockedJob(tx,tenantId,id,req.user!.id);
    if(input.status==="completed" && job.type!=="express_job" && !input.note) fail("Add a work report describing what was done before completing the job.",400);
    if(input.status==="completed" && job.type==="express_job") await requireExpressCompletion(tx,id,tenantId);
    if(!technicianCanTransition(job.status,input.status,job.type)) fail("Technicians can start work, complete work with a report, or return Work Started to Inspection.");
    if(input.expected_status && input.expected_status!==job.status) fail("The stage changed. Refresh and try again.",409);
    if(input.status==="on_hold" && (!input.confirmed || !input.reason)) fail("Confirm the return to Inspection and provide a reason.",400);
    if(job.type!=="express_job" && ["in_progress","completed"].includes(input.status) && (job.type!=="quick_repair" || job.quotation_id)) {
      if(quote?.status!=="approved") fail("Customer approval is required before starting work.",409);
      const parts=await tx.select().from(jobPartsTable).where(and(eq(jobPartsTable.job_id,id),eq(jobPartsTable.tenant_id,tenantId)));
      const lines=await tx.select().from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quotation_id,quote.id));
      if(!quotationItemsMatch(parts,lines)) fail("The inspection changed. An Admin or Owner must obtain fresh approval.",409);
    }
    if (input.status==="in_progress" && job.type==="service_job" && job.status==="qc" && !await getWorkDispatch(tx,job,quote))
      fail("Wait for the workshop to send the approved work to you.",409);
    const now=new Date();
    await updateWorkTimer(tx,job,input.status,req.user!.id,now);
    if(input.status==="completed" && job.type!=="express_job") await tx.insert(jobNotesTable).values({
      job_id:id,tenant_id:tenantId,type:"report",note:input.note!,created_by:req.user!.id,created_at:now,
    });
    const [updated]=await tx.update(jobsTable).set({status:input.status,updated_at:now,updated_by:req.user!.id,
      ...(input.status==="completed"?{completed_at:now}:{}),
      ...(input.status==="in_progress"?{started_at:job.started_at??new Date()}:{})}).where(eq(jobsTable.id,id)).returning();
    await tx.insert(jobStatusHistoryTable).values({job_id:id,tenant_id:tenantId,from_status:job.status,to_status:input.status,
      changed_by:req.user!.id,note:input.status==="completed"?`${req.user!.name} completed the work${input.note ? `: ${input.note}` : "."}`:`${req.user!.name}: ${input.reason || "Started work"}`});
    return {...selectFields(updated,SAFE_JOB_FIELDS),completed_at:updated.completed_at,technician_stage:technicianStage(updated.status)};
  });
  if(input.status==="completed") {
    try {
      await notifyCustomerEvent({event:"vehicle_ready",kind:"job",id,tenantId,version:job.completed_at!.toISOString()});
    } catch {
      logger.warn({jobId:id},"Completion saved; collection notification could not be queued");
    }
  }
  res.json({job});
});
const findingsBody=z.object({findings:z.string().trim().min(1).max(5000),estimated_hours:z.number().min(0.25).max(999).multipleOf(0.25),expected_status:z.string().optional()}).strict();
router.post("/jobs/:id/inspection/start",async(req:AuthRequest,res)=>{
  const id=idSchema.parse(req.params.id), tenantId=req.user!.tenantId;
  const input=z.object({expected_status:z.string().optional()}).strict().parse(req.body??{});
  const job=await db.transaction(async tx=>{
    const {job,quote}=await lockedJob(tx,tenantId,id,req.user!.id);
    if(["quick_repair","express_job"].includes(job.type??"")) fail("Express jobs do not use a separate inspection. Record the work and complete the job.",409);
    if(input.expected_status && input.expected_status!==job.status) fail("The stage changed. Refresh and try again.",409);
    if(!["waiting","on_hold"].includes(job.status)) fail("Inspection can only start on a checked-in vehicle that is not yet with the estimation.",409);
    if(job.type==="service_job" && job.status==="waiting" && (!job.technician_id || !job.bay?.trim())) fail("Assign a technician and bay first.",409);
    if(job.type==="express_job") {
      const [intake]=await tx.select({note:jobNotesTable.note}).from(jobNotesTable).where(and(
        eq(jobNotesTable.job_id,id),eq(jobNotesTable.tenant_id,tenantId),eq(jobNotesTable.type,"check_in"))).limit(1);
      if(!parseCheckIn(intake?.note)) fail("Ask an Admin or Owner to complete the vehicle check-in first.",409);
    }
    editable(job,quote);
    if(await openInspectionLog(tx,job)) fail("The inspection is already running.",409);
    const now=new Date();
    await startInspectionTimer(tx,job,req.user!.id,now);
    if(job.status==="on_hold") return job;
    const [updated]=await tx.update(jobsTable).set({status:"on_hold",updated_at:now,updated_by:req.user!.id}).where(eq(jobsTable.id,id)).returning();
    await tx.insert(jobStatusHistoryTable).values({job_id:id,tenant_id:tenantId,from_status:job.status,to_status:"on_hold",
      changed_by:req.user!.id,note:`${req.user!.name} started the inspection`});
    return updated;
  });
  res.status(201).json({job:{...selectFields(job,SAFE_JOB_FIELDS),technician_stage:technicianStage(job.status)}});
});
router.post("/jobs/:id/inspection/submit",async(req:AuthRequest,res)=>{
  const id=idSchema.parse(req.params.id), tenantId=req.user!.tenantId, input=findingsBody.parse(req.body);
  const job=await retryOnSeqConflict(()=>db.transaction(async tx=>{
    const {job,quote}=await lockedJob(tx,tenantId,id,req.user!.id);
    if(job.type==="express_job") fail("Submit the Job Completion Report to finish this Express Job. It has no estimation stage.",409);
    if(job.type==="quick_repair") fail("Express jobs do not use a separate inspection.",400);
    if(input.expected_status && input.expected_status!==job.status) fail("The stage changed. Refresh and try again.",409);
    if(job.status!=="on_hold") fail("Only an inspection in progress can be submitted.",409);
    editable(job,quote);
    const log=await openInspectionLog(tx,job);
    if(!log) fail("Start the inspection before submitting findings.",409);
    const [{total}]=await tx.select({total:count()}).from(jobPartsTable).where(and(eq(jobPartsTable.job_id,id),eq(jobPartsTable.tenant_id,tenantId)));
    if(!total) fail("Add the services and parts the vehicle needs before submitting.",400);
    const now=new Date();
    const closed=await closeTimeLog(tx,log,now);
    await saveInspectionSummary(tx, job, input.findings, req.user!.id);
    await tx.insert(jobNotesTable).values({job_id:id,tenant_id:tenantId,type:"technician",note:`Inspection findings: ${input.findings}\nEstimated time to complete: ${input.estimated_hours} h`,created_by:req.user!.id,created_at:now});
    const [updated]=await tx.update(jobsTable).set({status:"qc",updated_at:now,updated_by:req.user!.id}).where(eq(jobsTable.id,id)).returning();
    await tx.insert(jobStatusHistoryTable).values({job_id:id,tenant_id:tenantId,from_status:job.status,to_status:"qc",
      changed_by:req.user!.id,note:`${req.user!.name} submitted inspection findings for estimation (${closed.minutes} min inspection)`});
    // Same draft quotation as the manager's Move to Estimation, created in the same transaction.
    await ensureInspectionQuotation(tx,tenantId,id,req.user!.id);
    const [withQuote]=await tx.select().from(jobsTable).where(eq(jobsTable.id,id));
    // The technician's time estimate pre-fills the quotation's estimated hours.
    if(withQuote.quotation_id) await tx.update(quotationsTable).set({estimated_hours:String(input.estimated_hours),updated_at:now})
      .where(and(eq(quotationsTable.id,withQuote.quotation_id),eq(quotationsTable.tenant_id,tenantId),eq(quotationsTable.status,"draft")));
    return withQuote;
  }));
  res.json({job:{...selectFields(job,SAFE_JOB_FIELDS),technician_stage:technicianStage(job.status)}});
});
// Explicit default-deny, including undocumented endpoints and alternative HTTP methods.
router.use((_req,res)=>{res.status(403).json({error:"This action is not available to technicians."});});
router.use((err:any,_req:any,res:any,_next:any)=>{
  res.status(err instanceof z.ZodError ? 400 : err.status || 500).json({error:err instanceof z.ZodError ? "Invalid technician request." : err.status ? err.message : "The request could not be completed."});
});
export default router;
