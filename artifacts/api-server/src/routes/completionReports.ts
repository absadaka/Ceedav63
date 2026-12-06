import { Router } from "express";
import { randomUUID } from "node:crypto";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import type { AuthRequest } from "../middleware/requireTenant.js";
import { actionSchema, saveReportSchema, expressReportBody, reportBodySchema } from "../lib/completionReportSchema.js";
import { reportTransaction, authorizedJob, loadReport, contextAndDefaults, envelope, history, persistChildren,
  validateReferences, requireEdit, revisionMatches, reportAction, managerRoles, deny, type Actor } from "../services/completionReports.js";
import { reserveEvidence, confirmEvidence, evidenceBytes, reportImages } from "../services/reportEvidence.js";
import { EVIDENCE_RESERVATION_WINDOW } from "../services/reportEvidencePolicy.js";
import { renderCompletionReportPdf } from "../services/completionReportPdf.js";
import { sendEmail } from "../services/email.js";
import { summarizeReport } from "../services/reportSummary.js";
import { workshopCategoriesForTenant } from "../services/workshopCategories.js";

const router=Router();
const uuid=z.string().uuid();
function actor(req:AuthRequest):Actor {if(!req.user) deny("Sign in to access reports.",401);return req.user;}
async function workshopBranding(tx: any, tenantId: string) {
  const { rows: [shop] } = await tx.query("SELECT name,logo_url FROM tenants WHERE id=$1", [tenantId]);
  return { name: shop?.name || "Workshop", logoUrl: shop?.logo_url ?? null, tenantId };
}
// Bound storage and PDF requests per authenticated account.
const expensive=rateLimit({windowMs:60_000,limit:15,keyGenerator:(req:AuthRequest)=>req.user?.id??"unauthenticated",
  standardHeaders:true,legacyHeaders:false,message:{error:"Too many report requests. Wait a minute and retry."}});
router.use((req:AuthRequest,_res,next)=>{actor(req);next();});
router.get("/job/:jobId",async(req:AuthRequest,res)=>{
  const user=actor(req),jobId=uuid.parse(req.params.jobId);
  res.json(await reportTransaction(user,async tx=>{
    const job=await authorizedJob(tx,user,jobId);
    const {rows:[report]}=await tx.query("SELECT * FROM job_reports WHERE tenant_id=$1 AND job_id=$2",[user.tenantId,job.id]);
    if(report&&user.role==="technician"&&report.technician_id!==user.id) deny("This report belongs to another technician.");
    return envelope(tx,user,job,report);
  }));
});
router.post("/job/:jobId",async(req:AuthRequest,res)=>{
  const user=actor(req),jobId=uuid.parse(req.params.jobId);
  res.status(201).json(await reportTransaction(user,async tx=>{
    const job=await authorizedJob(tx,user,jobId);
    const {rows:[existing]}=await tx.query("SELECT * FROM job_reports WHERE tenant_id=$1 AND job_id=$2",[user.tenantId,job.id]);
    if(existing) {
      if(user.role==="technician"&&existing.technician_id!==user.id) deny("This report belongs to another technician.");
      return envelope(tx,user,job,existing);
    }
    if(user.role==="technician"&&!job.assigned) deny("Only an assigned technician can create a report.");
    const technicianId=user.role==="technician"?user.id:
      (job.technician_id || (["admin","owner"].includes(user.role) ? user.id : null));
    if(!technicianId) deny("Assign a technician before creating the report.",409);
    const {rows:[tech]}=await tx.query("SELECT id FROM users WHERE tenant_id=$1 AND id=$2",[user.tenantId,technicianId]);
    if(!tech) deny("The assigned technician does not belong to this workshop.",409);
    const {context,defaults}=await contextAndDefaults(tx,user,job);
    const {rows:[report]}=await tx.query(`INSERT INTO job_reports(tenant_id,job_id,technician_id,vehicle_id,client_id,context,body)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,[user.tenantId,job.id,technicianId,context.vehicle_id,context.client_id,JSON.stringify(context),JSON.stringify(defaults)]);
    await persistChildren(tx,user,report,defaults);
    await history(tx,user,report,"created");
    return envelope(tx,user,job,report);
  }));
});
router.get("/:id",async(req:AuthRequest,res)=>{
  const user=actor(req),id=uuid.parse(req.params.id);
  res.json(await reportTransaction(user,async tx=>{const {job,report}=await loadReport(tx,user,id);return envelope(tx,user,job,report);}));
});
router.put("/:id",async(req:AuthRequest,res)=>{
  const user=actor(req),id=uuid.parse(req.params.id),input=saveReportSchema.parse(req.body);
  res.json(await reportTransaction(user,async tx=>{
    const {job,report}=await loadReport(tx,user,id);requireEdit(user,report,job);revisionMatches(report,input.revision);
    input.body=expressReportBody(input.body,job.type);
    await validateReferences(tx,user,report,input.body);
    report.body=input.body;report.revision++;
    await tx.query("UPDATE job_reports SET body=$3,revision=$4,updated_at=now() WHERE tenant_id=$1 AND id=$2",[user.tenantId,id,JSON.stringify(input.body),report.revision]);
    await persistChildren(tx,user,report,input.body);await history(tx,user,report,"saved");
    return envelope(tx,user,job,report);
  }));
});
router.post("/:id/action",async(req:AuthRequest,res)=>{
  const user=actor(req),id=uuid.parse(req.params.id),input=actionSchema.parse(req.body);
  res.json(await reportTransaction(user,async tx=>{
    const {job,report}=await loadReport(tx,user,id);
    await reportAction(tx,user,report,job,input);return envelope(tx,user,job,report);
  }));
});
router.post("/:id/preview",expensive,async(req:AuthRequest,res)=>{
  const user=actor(req),id=uuid.parse(req.params.id),{revision,history_id}=z.object({revision:z.number().int(),history_id:uuid.optional()}).parse(req.body);
  const pdf=await reportTransaction(user,async tx=>{
    const {report}=await loadReport(tx,user,id);revisionMatches(report,revision);
    let source=report;
    if(history_id){
      const {rows:[event]}=await tx.query("SELECT snapshot FROM job_report_history WHERE tenant_id=$1 AND report_id=$2 AND id=$3 AND action='approve'",[user.tenantId,id,history_id]);
      if(!event) deny("Approved report version not found.",404);
      source=event.snapshot;
    }
    return renderCompletionReportPdf({report:source,context:source.context,body:source.body,images:await reportImages(tx,user.tenantId,source),shop:await workshopBranding(tx,user.tenantId)});
  });
  res.set({"Content-Type":"application/pdf","Content-Disposition":'inline; filename="ceeda-job-completion-report.pdf"',"Cache-Control":"private, no-store"}).send(pdf);
});
// Drafts the final comments from the unsaved form; the technician reviews and saves it like any other edit.
router.post("/:id/summary",expensive,async(req:AuthRequest,res)=>{
  const user=actor(req),id=uuid.parse(req.params.id),{body}=z.object({body:reportBodySchema}).parse(req.body);
  const vehicle=await reportTransaction(user,async tx=>{
    const {job,report}=await loadReport(tx,user,id);requireEdit(user,report,job);
    return String(report.context?.vehicle??"");
  });
  const categories = await workshopCategoriesForTenant(user.tenantId);
  res.json({summary:await summarizeReport(body,vehicle,categories.map(category => category.label))});
});
router.post("/:id/upload",expensive,async(req:AuthRequest,res)=>{
  const user=actor(req),id=uuid.parse(req.params.id);
  const input=z.object({name:z.string().max(200),size:z.number().int().positive().max(10*1024*1024),contentType:z.string()}).parse(req.body);
  if(input.contentType.startsWith("image/")&&input.size>10*1024*1024) deny("Images must be under 10 MB.",400);
  res.json(await reportTransaction(user,async tx=>{
    const {job,report}=await loadReport(tx,user,id);requireEdit(user,report,job);
    const {rows:[count]}=await tx.query(`SELECT count(*)::int AS total FROM job_report_assets
      WHERE tenant_id=$1 AND report_id=$2 AND (confirmed=true OR created_at >= now()-$3::interval)`,
      [user.tenantId,id,EVIDENCE_RESERVATION_WINDOW]);
    if(count.total>=80) deny("The upload limit for this report has been reached.",400);
    const upload=await reserveEvidence(input.contentType),assetId=randomUUID();
    await tx.query("INSERT INTO job_report_assets(id,tenant_id,report_id,uploader_id,object_path,content_type,size) VALUES($1,$2,$3,$4,$5,$6,$7)",
      [assetId,user.tenantId,id,user.id,upload.objectPath,input.contentType,input.size]);
    return {asset_id:assetId,uploadURL:upload.uploadURL};
  }));
});
router.post("/:id/assets/:assetId/confirm",expensive,async(req:AuthRequest,res)=>{
  const user=actor(req),id=uuid.parse(req.params.id),assetId=uuid.parse(req.params.assetId);
  res.json(await reportTransaction(user,async tx=>{
    const {job,report}=await loadReport(tx,user,id);requireEdit(user,report,job);
    const {rows:[asset]}=await tx.query(`SELECT *, created_at < now()-$4::interval AS expired
      FROM job_report_assets WHERE tenant_id=$1 AND report_id=$2 AND id=$3 FOR UPDATE`,
      [user.tenantId,id,assetId,EVIDENCE_RESERVATION_WINDOW]);
    if(!asset||asset.uploader_id!==user.id) deny("Upload not found.",404);
    if(!asset.confirmed){
      if(asset.expired) deny("This photo upload expired. Please upload the photo again.",409);
      const final=await confirmEvidence(asset);
      await tx.query("UPDATE job_report_assets SET object_path=$4,content_type=$5,size=$6,confirmed=true WHERE tenant_id=$1 AND report_id=$2 AND id=$3",[user.tenantId,id,assetId,final.object_path,final.content_type,final.size]);
    }
    return {asset_id:assetId};
  }));
});
router.get("/:id/assets/:assetId",async(req:AuthRequest,res)=>{
  const user=actor(req),id=uuid.parse(req.params.id),assetId=uuid.parse(req.params.assetId);
  const result=await reportTransaction(user,async tx=>{
    await loadReport(tx,user,id);
    const {rows:[asset]}=await tx.query("SELECT * FROM job_report_assets WHERE tenant_id=$1 AND report_id=$2 AND id=$3 AND confirmed=true",[user.tenantId,id,assetId]);
    if(!asset) deny("Evidence not found.",404);
    return {bytes:await evidenceBytes(asset),type:asset.content_type};
  });
  res.set({"Content-Type":result.type,"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}).send(result.bytes);
});
router.post("/:id/share",expensive,async(req:AuthRequest,res)=>{
  const user=actor(req),id=uuid.parse(req.params.id),input=z.object({revision:z.number().int(),channels:z.array(z.literal("email")).length(1)}).parse(req.body);
  if(!managerRoles.includes(user.role)) deny("Only a Service Advisor, Admin or Owner can share approved reports.");
  const result=await reportTransaction(user,async tx=>{
    const {report}=await loadReport(tx,user,id);revisionMatches(report,input.revision);
    if(report.status!=="approved") deny("Report must be approved before sharing.",409);
    const {rows:[customer]}=await tx.query("SELECT email FROM clients WHERE tenant_id=$1 AND id=$2",[user.tenantId,report.client_id]);
    const pdf=await renderCompletionReportPdf({report,context:report.context,body:report.body,images:await reportImages(tx,user.tenantId,report),shop:await workshopBranding(tx,user.tenantId)});
    const sent=customer?.email?await sendEmail({to:customer.email,subject:`Job completion report — ${report.context.job_ref}`,
      html:"<p>Your approved vehicle job completion report is attached.</p>",tenantId:user.tenantId,shopName:report.context.workshop_name,
      attachments:[{filename:`job-completion-v${report.version}.pdf`,content:pdf}]}):{success:false,reason:"Customer has no email address."};
    await tx.query("INSERT INTO message_log(tenant_id,document_type,document_id,channel,recipient,status,provider_id,error) VALUES($1,'job_report',$2,'email',$3,$4,$5,$6)",
      [user.tenantId,id,customer?.email??null,sent.success?"sent":"failed","id" in sent?sent.id:null,"reason" in sent?sent.reason:null]);
    await history(tx,user,report,sent.success?"shared":"share_failed",sent.success?"Sent by email":("reason" in sent?sent.reason:"Email failed")??"Email failed");
    return {results:{email:{success:sent.success,error:"reason" in sent?sent.reason:undefined}}};
  });
  res.json(result);
});
router.use((error:any,_req:any,res:any,_next:any)=>{
  if(error instanceof z.ZodError){res.status(400).json({error:error.issues.map(i=>`${i.path.join(".")}: ${i.message}`).join("; ")});return;}
  const status=Number.isInteger(error.status)&&error.status>=400&&error.status<600?error.status:500;
  if(status===500) console.error("Completion report request failed",error.code??error.name);
  res.status(status).json({error:status===500?"The report operation failed. Your saved draft is unchanged; please retry.":error.message});
});
export default router;
