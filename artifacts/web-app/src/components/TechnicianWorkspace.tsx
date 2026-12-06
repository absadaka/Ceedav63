import { useState } from "react";
import { JobWorkTimer } from "./JobWorkTimer";
import { InspectionAiWriter } from "./InspectionSummary";
import { CompletionReportDialog } from "./completion-report/CompletionReportDialog";
import { Link, useLocation } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { getTenantSlug } from "@/lib/tenant";
import { getSession } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { EXPRESS_CARD_CLASS } from "@/lib/expressAppearance";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";

const API=import.meta.env.BASE_URL.replace(/\/$/,"");
async function request(path:string,tenant:string,body?:unknown) {
  const response=await fetch(`${API}/api/${path}${path.includes("?")?"&":"?"}tenant=${encodeURIComponent(tenant)}`,
    body===undefined?undefined:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const data=await response.json();
  if(!response.ok) throw new Error(data.error||"The request failed.");
  return data;
}
function vehicle(row:any) {return [row.vehicle_plate||row.plate_number,row.vehicle_make||row.make,row.vehicle_model||row.model,row.vehicle_year||row.year,row.vehicle_color||row.color].filter(Boolean).join(" · ");}
function LoadState({query}:{query:any}) {
  if(query.isLoading)return <p>Loading…</p>;
  if(query.error)return <div role="alert" className="rounded-lg border p-4"><p>{query.error.message}</p><Button variant="outline" onClick={()=>query.refetch()}>Retry</Button></div>;
  return null;
}
function JobBoard({tenant,expressJobs=false}:{tenant:string;expressJobs?:boolean}) {
  const [search,setSearch]=useState(""),[view,setView]=useState<"active"|"history">("active"),[page,setPage]=useState(1);
   const result=useQuery({queryKey:["technician-jobs",getSession()?.email,getSession()?.tenantId,tenant,expressJobs,view,page,search],
    queryFn:()=>request(`jobs?view=${view}&page=${page}&limit=50&search=${encodeURIComponent(search)}${view==="active"?`&type=${expressJobs?"express_job":"service_job"}`:""}`,tenant),refetchInterval:15000});
   const jobCard=(job:any)=><Link key={job.id} href={`/${job.type==="express_job"?"express-jobs":job.type==="quick_repair"?"express-jobs/history":"jobs"}/${job.id}?tenant=${encodeURIComponent(tenant)}`} className={cn("block rounded-lg border p-4 space-y-1 transition-colors",job.type==="express_job"?EXPRESS_CARD_CLASS:"bg-background hover:border-primary")}>
    <p className="text-sm font-mono">{job.ref} · {job.type==="express_job"?"Express":job.type==="quick_repair"?"Previous Express history":"Job Card"}</p><h3 className="font-semibold">{job.client_name||"Customer"}</h3>
    <p className="text-sm">{vehicle(job)}</p><p className="text-sm text-muted-foreground">{job.customer_concern}</p>
    {view==="history"&&job.completed_at&&<p className="text-xs text-muted-foreground">Work completed {new Date(job.completed_at).toLocaleString()}</p>}
  </Link>;
   return <section className="space-y-5"><div className="flex flex-wrap items-center justify-between gap-3"><h1 className="page-title">{expressJobs?"Express":"Job Cards"}</h1>
    {expressJobs&&<Link href={`/express-jobs/history?tenant=${encodeURIComponent(tenant)}`} className="text-sm text-primary underline">Previous Express history</Link>}</div>
    <div className="flex flex-wrap gap-2"><Button variant={view==="active"?"default":"outline"} onClick={()=>{setView("active");setPage(1);}}>Assigned to me</Button>
      <Button variant={view==="history"?"default":"outline"} onClick={()=>{setView("history");setPage(1);}}>Completed history</Button></div>
    <p className="text-sm text-muted-foreground">{view==="history"?"All Job Cards and Express work you completed, including older and delivered jobs.":"Only jobs currently assigned to you are shown."}</p>
    <Input aria-label="Search job cards" placeholder="Search reference, customer, vehicle or issue…" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}} />
    <LoadState query={result}/>
    {view==="history"?<div className="grid md:grid-cols-2 gap-4">{(result.data?.data||[]).map(jobCard)}</div>:<div className="grid md:grid-cols-2 gap-5">{(expressJobs?[["waiting","Checked-in"],["on_hold","Inspection"]]:[["on_hold","Inspection"],["in_progress","Work Started"]]).map(([stage,label])=>
      <section key={stage} className="rounded-xl bg-muted/40 p-4 space-y-3"><h2 className="font-semibold">{label}</h2>
        {(result.data?.data||[]).filter((j:any)=>(expressJobs?j.status:j.technician_stage)===stage).map(jobCard)}
      </section>)}</div>}
    {result.data?.total===0&&<p className="rounded-lg border p-5">{view==="history"?"No completed jobs found.":"No assigned jobs found."}</p>}
    {result.data&&result.data.total>50&&<div className="flex items-center gap-3">
      <Button variant="outline" disabled={page===1||result.isFetching} onClick={()=>setPage(p=>p-1)}>Previous</Button>
      <span className="text-sm">Page {page} of {Math.ceil(result.data.total/50)} · {result.data.total} jobs</span>
      <Button variant="outline" disabled={page*50>=result.data.total||result.isFetching} onClick={()=>setPage(p=>p+1)}>Next</Button>
    </div>}</section>;
}
function JobView({tenant,id}:{tenant:string;id:string}) {
  const qc=useQueryClient();
  const [workNote,setWorkNote]=useState("");
  const [description,setDescription]=useState(""),[qty,setQty]=useState("1"),[selected,setSelected]=useState("");
  const [returnOpen,setReturnOpen]=useState(false),[reason,setReason]=useState("");
  const [completeOpen,setCompleteOpen]=useState(false),[submitOpen,setSubmitOpen]=useState(false),[findings,setFindings]=useState(""),[estHours,setEstHours]=useState("");
  const result=useQuery({queryKey:["technician-job",getSession()?.email,getSession()?.tenantId,tenant,id],queryFn:()=>request(`jobs/${id}`,tenant),refetchInterval:15000});
  const catalog=useQuery({queryKey:["technician-catalog",tenant],queryFn:()=>request("settings/catalog",tenant)});
  const mutation=useMutation({mutationFn:({action,body}:{action:string;body:unknown})=>request(`jobs/${id}/${action}`,tenant,body),
    onSuccess:(_data,variables)=>{qc.invalidateQueries({queryKey:["technician-job"]});qc.invalidateQueries({queryKey:["technician-jobs"]});qc.invalidateQueries({queryKey:["job-report"]});setDescription("");setSelected("");setQty("1");setReturnOpen(false);setReason("");setCompleteOpen(false);setSubmitOpen(false);setFindings("");setEstHours("");setWorkNote("");
      toast.success((variables.body as any)?.status==="completed"?"Work completed."
        :variables.action==="inspection/start"?"Inspection started. The timer is running."
        :variables.action==="inspection/submit"?"Findings submitted to the Admin and Owner for the quotation.":"Saved");},
    onError:(error:Error)=>{toast.error(error.message);qc.invalidateQueries({queryKey:["technician-job"]});}});
  const data=result.data,job=data?.job;
  if(result.error||!job)return <><Link href={`/jobs?tenant=${encodeURIComponent(tenant)}`}>Back to Job Cards</Link><LoadState query={result}/></>;
  const inspection=job.technician_stage==="on_hold",locked=!!data.inspection_locked,finished=job.technician_stage==="completed",readOnly=!!data.read_only;
  const inspectionStatus=data.inspection_status as "not_started"|"running"|"submitted"|null;
   const expressJob=job.type==="express_job";
   const canEdit=inspection&&!locked&&!readOnly&&(expressJob?data.check_in_complete:inspectionStatus!=="not_started"), back=expressJob?"express-jobs":job.type==="quick_repair"?"express-jobs/history":"jobs";
  return <section className="space-y-5 max-w-5xl">
    {data.inspection_manual && <p role="status" className="rounded-lg border bg-muted p-4">An Admin or Owner is completing this inspection manually. The inspection is read-only.</p>}
     <Link href={`/${back}?tenant=${encodeURIComponent(tenant)}`} className="text-primary text-sm">Back to {expressJob?"Express":job.type==="quick_repair"?"previous Express history":"Job Cards"}</Link>
    <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="page-title">{job.ref}</h1><span className="rounded-full bg-muted px-4 py-2">{expressJob ? job.status === "delivered" ? "Delivered" : ["completed","invoiced","paid"].includes(job.status) ? "Work Done" : "Checked-in" : finished?"Work Completed":inspectionStatus==="submitted"?"Findings submitted":inspection?"Inspection":"Work Started"}</span></div>
    <article className="rounded-xl border bg-background p-5 space-y-2"><h2 className="font-semibold">{job.client_name}</h2><p>{vehicle(job)}</p><p>{job.customer_concern||"No customer request recorded"}</p>
      {job.scheduled_date&&<p className="text-sm">{job.scheduled_date}</p>}{job.bay&&<p className="text-sm">Bay {job.bay}</p>}</article>
    {locked&&<p role="status" className="rounded-lg border bg-muted p-4">Inspection approved. Only an Admin or Owner can change inspection notes, services or parts.</p>}
    {readOnly&&!data.inspection_manual&&<p className="rounded-lg border p-4">{expressJob ? "Read-only Express work history." : "Read-only job history. Your work reports remain available here."}</p>}
    {!readOnly&&job.status==="qc"&&locked&&<p role="status" className="rounded-lg border border-primary/30 bg-primary/5 p-4 text-primary">
      {data.work_dispatched ? "Approved work has been sent to you. Press Start the Work when you begin; your timer will start then." : "Waiting for the workshop to send the approved work to you."}
    </p>}
    <div className="flex flex-wrap gap-3">
      {!expressJob&&inspection&&!readOnly&&!locked&&inspectionStatus==="not_started"&&<Button disabled={mutation.isPending} onClick={()=>mutation.mutate({action:"inspection/start",body:{expected_status:job.status}})}>Start Inspection</Button>}
      {inspection&&!readOnly&&!locked&&inspectionStatus==="running"&&!expressJob&&<Button disabled={mutation.isPending} onClick={()=>{setFindings(current=>current||data.inspectionSummary||"");setSubmitOpen(true);}}>Stop &amp; submit findings</Button>}
      {expressJob&&["waiting","on_hold"].includes(job.status)&&!readOnly&&<Button disabled={!data.check_in_complete||!data.parts.length||mutation.isPending} onClick={()=>mutation.mutate({action:"status",body:{status:"completed",expected_status:job.status}})}>Complete Job</Button>}
      {!expressJob&&inspection&&!readOnly&&(locked||inspectionStatus!=="not_started"&&inspectionStatus!=="running")&&<Button disabled={!data.can_start||mutation.isPending} onClick={()=>mutation.mutate({action:"status",body:{status:"in_progress",expected_status:job.status}})}>Start the Work</Button>}
      {!inspection&&!finished&&!readOnly&&<>
        <Button disabled={mutation.isPending||job.status!=="in_progress"} onClick={()=>setCompleteOpen(true)}>Job completed</Button>
        <Button variant="outline" disabled={mutation.isPending} onClick={()=>setReturnOpen(true)}>Return to Inspection</Button>
      </>}
      {!expressJob&&(finished||readOnly)&&<Button variant="outline" onClick={()=>setCompleteOpen(true)}>Job Completion Report</Button>}
    </div>
    {!expressJob&&inspection&&!readOnly&&!locked&&inspectionStatus==="not_started"&&<p className="text-sm text-muted-foreground">Press Start Inspection to begin the timer, then add your findings and the services and parts the vehicle needs.</p>}
    {inspection&&!readOnly&&inspectionStatus==="running"&&<p role="status" className="rounded-lg border bg-muted p-4">{expressJob?"Record services, parts and notes, then click Complete Job. The items will be used for the invoice.":"Inspection in progress. Add findings, services and parts, then stop and submit them for the quotation."}</p>}
    {inspectionStatus==="submitted"&&!locked&&<p role="status" className="rounded-lg border bg-muted p-4">Findings submitted. The Admin or Owner is preparing the quotation; work can start after the customer approves it.</p>}
    {!expressJob&&inspection&&!data.can_start&&!readOnly&&(locked||!inspectionStatus)&&<p className="text-sm text-muted-foreground">Customer approval is required before work can start.</p>}
    <JobWorkTimer logs={data.timeLogs}/>
    {expressJob&&!data.check_in_complete&&!readOnly&&<p className="rounded-lg border bg-muted p-4 text-sm">Ask an Admin or Owner to complete vehicle check-in before recording work.</p>}
    {expressJob && <article className="rounded-xl border bg-background p-5 space-y-3">
      <h2 className="font-semibold">Work notes</h2>
      {(data.techNotes||[]).map((entry:any)=><p key={entry.id} className="text-sm whitespace-pre-wrap">{entry.note}</p>)}
      {canEdit && <>
        <Textarea aria-label="Express work note" placeholder="Add an optional note about the work…" value={workNote} onChange={e=>setWorkNote(e.target.value)} maxLength={5000}/>
        <Button variant="outline" disabled={!workNote.trim()||mutation.isPending} onClick={()=>mutation.mutate({action:"notes",body:{note:workNote.trim()}})}>Save Note</Button>
      </>}
    </article>}
    {!expressJob&&(data.reportNotes||[]).length>0&&<article className="rounded-xl border bg-background p-5 space-y-4"><h2 className="font-semibold">Work reports</h2>
      <p className="text-sm text-muted-foreground">Shared with Admin and Owner and included on the customer invoice.</p>
      {data.reportNotes.map((n:any)=><div key={n.id} className="border-b py-2"><p className="whitespace-pre-wrap">{n.note}</p><p className="text-xs text-muted-foreground">{n.created_by_name} · {new Date(n.created_at).toLocaleString()}</p></div>)}
    </article>}
    <article className="rounded-xl border bg-background p-5 space-y-4"><h2 className="font-semibold">{expressJob ? "Work — services and parts" : "Inspection — services and parts"}</h2>
      {data.parts.length===0&&<p className="text-sm text-muted-foreground">No services or parts added.</p>}
      {data.parts.map((part:any)=><div key={part.id} className="flex justify-between gap-3 border-b py-2"><span>{part.description}{part.part_number&&` · ${part.part_number}`}</span><span>Qty {part.qty}</span></div>)}
      {canEdit&&<form onSubmit={e=>{e.preventDefault();mutation.mutate({action:"parts",body:{description,qty:Number(qty),...(selected?{catalog_item_id:selected}:{})}});}} className="space-y-3">
        <label className="block text-sm font-medium">Choose a service or part
          <select className="block w-full rounded-md border bg-background p-2 mt-1" value={selected} onChange={e=>{setSelected(e.target.value);setDescription((catalog.data?.items||[]).find((i:any)=>i.id===e.target.value)?.name||"");}}>
            <option value="">Custom service or part</option>{(catalog.data?.items||[]).map((item:any)=><option key={item.id} value={item.id}>{item.type==="part"?"Part":"Service"} · {item.name}</option>)}
          </select></label>
        <Input aria-label="Service or part description" placeholder="Service or part description" required maxLength={500} value={description} disabled={!!selected} onChange={e=>setDescription(e.target.value)}/>
        <Input aria-label="Quantity" type="number" min="0.01" max="99999" step="0.01" required value={qty} onChange={e=>setQty(e.target.value)}/>
        <Button disabled={mutation.isPending||!description.trim()}>Add service / part</Button>
      </form>}
    </article>
    <Dialog open={submitOpen} onOpenChange={setSubmitOpen}><DialogContent className="w-[calc(100%-2rem)] max-h-[90dvh] overflow-y-auto rounded-lg"><DialogHeader><DialogTitle>Stop inspection and submit findings?</DialogTitle><DialogDescription>The timer stops and your findings, services and parts go to the Admin and Owner to prepare the customer quotation.</DialogDescription></DialogHeader>
      {data.parts.length===0?<p role="alert" className="rounded-lg border p-3 text-sm">Add at least one service or part the vehicle needs before submitting.</p>
        :<p className="text-sm">{data.parts.length} service{data.parts.length===1?"":"s"} / part{data.parts.length===1?"":"s"} will be included.</p>}
      <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium">Inspection findings</span>
        <InspectionAiWriter jobId={id} tenant={tenant} text={findings} onChange={setFindings} disabled={mutation.isPending} />
      </div>
      <Textarea aria-label="Inspection findings" placeholder="Summarise what you found…" value={findings} onChange={e=>setFindings(e.target.value)} maxLength={5000}/>
      <p className="text-xs text-muted-foreground">Review this text before submitting. It will be saved to Job Card notes and quotation Notes.</p>
      <label className="block text-sm font-medium">Estimated time to complete the job (hours)
        <Input aria-label="Estimated time to complete the job in hours" data-testid="input-estimated-hours" className="mt-1" type="number" inputMode="decimal" min="0.25" max="999" step="0.25" placeholder="e.g. 2.5" value={estHours} onChange={e=>setEstHours(e.target.value)}/>
        <span className="block text-xs font-normal text-muted-foreground mt-1">In quarter hours, e.g. 0.5 = 30 minutes.</span>
      </label>
      {(()=>{const h=Number(estHours),hoursOk=estHours.trim()!==""&&h>=0.25&&h<=999&&Number.isInteger(h*4);return <>
        {estHours.trim()!==""&&!hoursOk&&<p role="alert" className="text-sm text-red-600">Enter hours from 0.25 to 999 in quarter-hour steps.</p>}
        <Button disabled={!findings.trim()||!hoursOk||data.parts.length===0||mutation.isPending} onClick={()=>mutation.mutate({action:"inspection/submit",body:{findings,estimated_hours:h,expected_status:job.status}})}>Stop timer &amp; submit</Button></>;})()}
    </DialogContent></Dialog>
    <Dialog open={returnOpen} onOpenChange={setReturnOpen}><DialogContent className="w-[calc(100%-2rem)] max-h-[90dvh] overflow-y-auto rounded-lg"><DialogHeader><DialogTitle>Return to Inspection?</DialogTitle><DialogDescription>Your name and reason will be recorded. An approved inspection remains locked for technicians.</DialogDescription></DialogHeader>
      <Textarea aria-label="Reason for returning to Inspection" placeholder="Reason for returning…" value={reason} onChange={e=>setReason(e.target.value)}/>
      <Button disabled={!reason.trim()||mutation.isPending} onClick={()=>mutation.mutate({action:"status",body:{status:"on_hold",reason,confirmed:true,expected_status:job.status}})}>Confirm return to Inspection</Button>
    </DialogContent></Dialog>
    {!expressJob&&<CompletionReportDialog jobId={id} tenant={tenant} open={completeOpen} onOpenChange={setCompleteOpen} onSubmitted={()=>{qc.invalidateQueries({queryKey:["technician-job"]});qc.invalidateQueries({queryKey:["technician-jobs"]});setCompleteOpen(false);}}/>}
  </section>;
}
export default function TechnicianWorkspace() {
  const [location]=useLocation(),tenant=getTenantSlug();
  const id=location.split("/").filter(Boolean)[1];
  const expressJobs=location.startsWith("/express-jobs");
  return id?<JobView key={id} tenant={tenant} id={id}/>:<JobBoard key={String(expressJobs)} tenant={tenant} expressJobs={expressJobs}/>;
}
