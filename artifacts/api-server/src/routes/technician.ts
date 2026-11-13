import { Router } from "express";
import { and, eq, inArray, desc, isNull } from "drizzle-orm";
import { z } from "zod";
import { db, jobsTable, bookingsTable, clientsTable, vehiclesTable, jobPartsTable,
  jobNotesTable, jobStatusHistoryTable, quotationsTable, quoteLineItemsTable, catalogItemsTable } from "@workspace/db";
import type { AuthRequest } from "../middleware/requireTenant.js";
import { TECHNICIAN_STATUSES, technicianStage, technicianCanTransition, selectFields, SAFE_JOB_FIELDS, SAFE_BOOKING_FIELDS } from "../lib/technicianPolicy.js";
import { quotationItemsMatch, withJobQuoteRevision } from "../services/quotationRevision.js";

const router = Router();
const idSchema = z.string().uuid();
const noteBody = z.object({ note: z.string().trim().min(1).max(5000) }).strict();
const itemBody = z.object({
  description: z.string().trim().min(1).max(500), part_number: z.string().max(100).nullable().optional(),
  qty: z.coerce.number().positive().max(99999), catalog_item_id: z.string().uuid().optional(),
}).strict();
function fail(message: string, status = 403): never { throw Object.assign(new Error(message), {status}); }
async function lockedJob(tx: any, tenantId: string, id: string) {
  const [job] = await tx.select().from(jobsTable).where(and(eq(jobsTable.id,id),eq(jobsTable.tenant_id,tenantId))).for("update");
  if (!job || !TECHNICIAN_STATUSES.includes(job.status as any)) fail("Job is not available in the technician workspace.",404);
  const [quote] = job.quotation_id ? await tx.select().from(quotationsTable).where(and(eq(quotationsTable.id,job.quotation_id),eq(quotationsTable.tenant_id,tenantId))).for("update") : [];
  return {job,quote};
}
function editable(job: any, quote: any) {
  if (quote?.status === "approved" || quote?.approved_at) fail("Inspection is approved. Only an Admin or Owner can change it.");
  if (!["on_hold","qc"].includes(job.status)) fail("Return to Inspection before changing inspection details.");
}
const jobsSelect = {
  id:jobsTable.id,ref:jobsTable.ref,type:jobsTable.type,status:jobsTable.status,priority:jobsTable.priority,bay:jobsTable.bay,
  started_at:jobsTable.started_at,created_at:jobsTable.created_at,scheduled_date:jobsTable.scheduled_date,
  customer_concern:jobsTable.customer_concern,technician_note:jobsTable.technician_note,technician_id:jobsTable.technician_id,
  mileage_in:jobsTable.mileage_in,client_name:clientsTable.name,make:vehiclesTable.make,model:vehiclesTable.model,
  year:vehiclesTable.year,color:vehiclesTable.color,plate_number:vehiclesTable.plate,
};
router.get(["/jobs","/jobs/kanban"], async (req: AuthRequest,res) => {
  const tenantId=req.user!.tenantId;
  const rows=await db.select(jobsSelect).from(jobsTable).leftJoin(clientsTable,eq(jobsTable.client_id,clientsTable.id))
    .leftJoin(vehiclesTable,eq(jobsTable.vehicle_id,vehiclesTable.id))
    .where(and(eq(jobsTable.tenant_id,tenantId),inArray(jobsTable.status,[...TECHNICIAN_STATUSES])))
    .orderBy(desc(jobsTable.updated_at)).limit(300);
  const data=rows.map(row=>({...selectFields(row,SAFE_JOB_FIELDS),technician_stage:technicianStage(row.status)}));
  res.json(req.path.endsWith("/kanban") ? {
    on_hold:data.filter(row=>row.technician_stage==="on_hold"),
    in_progress:data.filter(row=>row.technician_stage==="in_progress"),
  } : {data,total:data.length,page:1,limit:300});
});
router.get("/jobs/:id", async (req: AuthRequest,res) => {
  const id=idSchema.parse(req.params.id), tenantId=req.user!.tenantId;
  const [job]=await db.select(jobsSelect).from(jobsTable).leftJoin(clientsTable,eq(jobsTable.client_id,clientsTable.id))
    .leftJoin(vehiclesTable,eq(jobsTable.vehicle_id,vehiclesTable.id))
    .where(and(eq(jobsTable.id,id),eq(jobsTable.tenant_id,tenantId),inArray(jobsTable.status,[...TECHNICIAN_STATUSES])));
  if(!job) fail("Job not found in Inspection or Work Started.",404);
  const [link]=await db.select({quotation_id:jobsTable.quotation_id}).from(jobsTable).where(and(eq(jobsTable.id,id),eq(jobsTable.tenant_id,tenantId)));
  const [quote]=link.quotation_id ? await db.select({status:quotationsTable.status,approved_at:quotationsTable.approved_at}).from(quotationsTable)
    .where(and(eq(quotationsTable.id,link.quotation_id),eq(quotationsTable.tenant_id,tenantId))) : [];
  const parts=await db.select({id:jobPartsTable.id,description:jobPartsTable.description,part_number:jobPartsTable.part_number,qty:jobPartsTable.qty})
    .from(jobPartsTable).where(and(eq(jobPartsTable.job_id,id),eq(jobPartsTable.tenant_id,tenantId)));
  const notes=await db.select({id:jobNotesTable.id,note:jobNotesTable.note,created_at:jobNotesTable.created_at})
    .from(jobNotesTable).where(and(eq(jobNotesTable.job_id,id),eq(jobNotesTable.tenant_id,tenantId),eq(jobNotesTable.type,"technician"))).orderBy(desc(jobNotesTable.created_at));
  res.json({job:{...selectFields(job,SAFE_JOB_FIELDS),technician_stage:technicianStage(job.status)},
    inspection_locked:quote?.status==="approved" || !!quote?.approved_at,
    parts,techNotes:notes,reportNotes:[],timeLogs:[],totalMinutes:0,photos:[],assignments:[],statusHistory:[]});
});
router.get(["/bookings","/bookings/:id"],async(req:AuthRequest,res)=>{
  const tenantId=req.user!.tenantId;
  const id=req.params.id ? idSchema.parse(req.params.id):undefined;
  const rows=await db.select({id:bookingsTable.id,ref:bookingsTable.ref,status:bookingsTable.status,scheduled_at:bookingsTable.scheduled_at,
    duration_minutes:bookingsTable.duration_min,notes:bookingsTable.notes,client_name:clientsTable.name,
    vehicle_make:vehiclesTable.make,vehicle_model:vehiclesTable.model,vehicle_year:vehiclesTable.year,vehicle_color:vehiclesTable.color,vehicle_plate:vehiclesTable.plate})
    .from(bookingsTable).leftJoin(clientsTable,eq(bookingsTable.client_id,clientsTable.id)).leftJoin(vehiclesTable,eq(bookingsTable.vehicle_id,vehiclesTable.id))
    .where(and(eq(bookingsTable.tenant_id,tenantId),isNull(bookingsTable.deleted_at),id?eq(bookingsTable.id,id):undefined))
    .orderBy(desc(bookingsTable.scheduled_at)).limit(300);
  const rowsSafe=rows.map(row=>selectFields(row,SAFE_BOOKING_FIELDS));
  if(id && !rows.length) fail("Booking not found.",404);
  res.json(id?{booking:rowsSafe[0]}:{rows:rowsSafe,total:rowsSafe.length,page:1,limit:300});
});
router.get("/settings/catalog",async(req:AuthRequest,res)=>{
  const items=await db.select({id:catalogItemsTable.id,name:catalogItemsTable.name,type:catalogItemsTable.type,sku:catalogItemsTable.sku})
    .from(catalogItemsTable).where(and(eq(catalogItemsTable.tenant_id,req.user!.tenantId),eq(catalogItemsTable.is_active,true))).limit(500);
  res.json({items:items.map(item=>({...item,is_active:true}))});
});
router.post("/jobs/:id/notes",async(req:AuthRequest,res)=>{
  const id=idSchema.parse(req.params.id), {note}=noteBody.parse(req.body);
  const result=await db.transaction(async tx=>{
    const {job,quote}=await lockedJob(tx,req.user!.tenantId,id);editable(job,quote);
    const [row]=await tx.insert(jobNotesTable).values({job_id:id,tenant_id:req.user!.tenantId,type:"technician",note,created_by:req.user!.id}).returning({id:jobNotesTable.id,note:jobNotesTable.note,created_at:jobNotesTable.created_at});
    return row;
  });
  res.status(201).json({note:result});
});
router.post("/jobs/:id/parts",async(req:AuthRequest,res)=>{
  const id=idSchema.parse(req.params.id), input=itemBody.parse(req.body), tenantId=req.user!.tenantId;
  const part=await withJobQuoteRevision(id,tenantId,req.user!.id,async tx=>{
    const {job,quote}=await lockedJob(tx,tenantId,id);editable(job,quote);
    let price="0", description=input.description, partNumber=input.part_number;
    let lineType: "part" | "labour" = "part";
    if(input.catalog_item_id) {
      const [catalog]=await tx.select().from(catalogItemsTable).where(and(eq(catalogItemsTable.id,input.catalog_item_id),eq(catalogItemsTable.tenant_id,tenantId),eq(catalogItemsTable.is_active,true)));
      if(!catalog) fail("Catalog item not found.",404);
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
  const input=z.object({status:z.enum(["on_hold","in_progress"]),reason:z.string().trim().max(1000).optional(),
    confirmed:z.boolean().optional(),expected_status:z.string().optional()}).strict().parse(req.body);
  const job=await db.transaction(async tx=>{
    const {job,quote}=await lockedJob(tx,tenantId,id);
    if(!technicianCanTransition(job.status,input.status)) fail("Technicians can only start work or return Work Started to Inspection.");
    if(input.expected_status && input.expected_status!==job.status) fail("The stage changed. Refresh and try again.",409);
    if(input.status==="on_hold" && (!input.confirmed || !input.reason)) fail("Confirm the return to Inspection and provide a reason.",400);
    if(input.status==="in_progress") {
      if(quote?.status!=="approved") fail("Customer approval is required before starting work.",409);
      const parts=await tx.select().from(jobPartsTable).where(and(eq(jobPartsTable.job_id,id),eq(jobPartsTable.tenant_id,tenantId)));
      const lines=await tx.select().from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quotation_id,quote.id));
      if(!quotationItemsMatch(parts,lines)) fail("The inspection changed. An Admin or Owner must obtain fresh approval.",409);
    }
    const [updated]=await tx.update(jobsTable).set({status:input.status,updated_at:new Date(),updated_by:req.user!.id,
      ...(input.status==="in_progress"?{started_at:job.started_at??new Date()}:{})}).where(eq(jobsTable.id,id)).returning();
    await tx.insert(jobStatusHistoryTable).values({job_id:id,tenant_id:tenantId,from_status:job.status,to_status:input.status,
      changed_by:req.user!.id,note:`${req.user!.name}: ${input.reason || "Started work after customer approval"}`});
    return {...selectFields(updated,SAFE_JOB_FIELDS),technician_stage:technicianStage(updated.status)};
  });
  res.json({job});
});
// Explicit default-deny, including undocumented endpoints and alternative HTTP methods.
router.use((_req,res)=>{res.status(403).json({error:"This action is not available to technicians."});});
router.use((err:any,_req:any,res:any,_next:any)=>{
  res.status(err instanceof z.ZodError ? 400 : err.status || 500).json({error:err instanceof z.ZodError ? "Invalid technician request." : err.status ? err.message : "The request could not be completed."});
});
export default router;
