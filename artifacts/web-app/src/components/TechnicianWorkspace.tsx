import { useState } from "react";
import { JobWorkTimer } from "./JobWorkTimer";
import { InspectionAiWriter } from "./InspectionSummary";
import { CompletionReportDialog } from "./completion-report/CompletionReportDialog";
import CarBrandLogo from "./CarBrandLogo";
import "./technician/technician-portal.css";
import { Link, useLocation } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Search, ClipboardList, Wrench, CheckCircle2, Eye, MapPin, CalendarDays, Info, Play, History, User } from "lucide-react";
import { getTenantSlug } from "@/lib/tenant";
import { getSession } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";

const API=import.meta.env.BASE_URL.replace(/\/$/,"");
async function request(path:string,tenant:string,body?:unknown,method="POST") {
  const response=await fetch(`${API}/api/${path}${path.includes("?")?"&":"?"}tenant=${encodeURIComponent(tenant)}`,
    body===undefined?undefined:{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const data=await response.json();
  if(!response.ok) throw new Error(data.error||"The request failed.");
  return data;
}
function vehicle(row:any) {return [row.vehicle_plate||row.plate_number,row.vehicle_make||row.make,row.vehicle_model||row.model,row.vehicle_year||row.year,row.vehicle_color||row.color].filter(Boolean).join(" · ");}
function carLine(row:any) {return [[row.vehicle_make||row.make,row.vehicle_model||row.model].filter(Boolean).join(" "),row.vehicle_plate||row.plate_number,row.vehicle_year||row.year,row.vehicle_color||row.color].filter(Boolean).join(" · ");}
const makeOf=(row:any)=>row.vehicle_make||row.make||null;
const jobHref=(job:any,tenant:string)=>`/${job.type==="express_job"?"express-jobs":job.type==="quick_repair"?"express-jobs/history":"jobs"}/${job.id}?tenant=${encodeURIComponent(tenant)}`;
const typeLabel=(t:string)=>t==="express_job"?"Express":t==="quick_repair"?"Previous Express history":"Job Card";
const fmt=(d?:string)=>d?new Date(d).toLocaleString(undefined,{month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit"}):"—";

type Tone="blue"|"amber"|"green"|"violet"|"slate";
function statusPill(job:any):[string,Tone] {
  const s=job.status;
  if(s==="delivered")return["Delivered","slate"];
  if(s==="cancelled")return["Cancelled","slate"];
  if(["completed","invoiced","paid"].includes(s))return["Work Done","green"];
  if(job.technician_stage==="approved"||job.work_dispatched)return["Approved","blue"];
  if(job.type==="express_job")return s==="waiting"?["Checked-in","blue"]:["Inspection","blue"];
  if(job.technician_stage==="in_progress"||s==="in_progress")return["In Progress","amber"];
  return["Inspection","blue"];
}
const Pill=({label,tone,testId}:{label:string;tone:Tone;testId?:string})=><span className="tp-pill" data-tone={tone} data-testid={testId}>{label}</span>;

function LoadState({query}:{query:any}) {
  if(query.isLoading)return <div aria-busy="true" aria-label="Loading" className="space-y-2"><div className="tp-skel h-20"/><div className="tp-skel h-20"/></div>;
  if(query.error)return <div role="alert" className="tp-banner" data-tone="amber"><div className="flex-1"><p>{query.error.message}</p>
    <Button className="mt-2" size="sm" variant="outline" onClick={()=>query.refetch()} data-testid="button-retry">Retry</Button></div></div>;
  return null;
}

function BoardCard({job,tenant}:{job:any;tenant:string}) {
  const [label,tone]=statusPill(job);
  return <Link href={jobHref(job,tenant)} className="tp-card" data-testid={`card-job-${job.id}`}>
    <div className="flex items-center justify-between gap-2"><span className="tp-mono font-bold text-[13.5px]">{job.ref}</span><Pill label={label} tone={tone}/></div>
    <div className="tp-meta"><User className="h-3.5 w-3.5 shrink-0"/><span className="font-medium text-[color:var(--tp-ink)]">{job.client_name||"Customer"}</span></div>
    <div className="tp-meta"><CarBrandLogo make={makeOf(job)} size={16}/><span>{carLine(job)||"Vehicle not recorded"}</span></div>
    {job.bay&&<div className="tp-meta"><MapPin className="h-3.5 w-3.5 shrink-0"/><span>Bay {job.bay}</span></div>}
    {job.customer_concern&&<p className="mt-2 line-clamp-2 text-[12px] text-[color:var(--tp-muted)]">{job.customer_concern}</p>}
    {job.completed_at&&<p className="mt-1.5 text-[11.5px] text-[color:var(--tp-muted)]">Completed {fmt(job.completed_at)}</p>}
  </Link>;
}

function Column({label,tone,icon:Icon,jobs,tenant,note,loading,failed,testId}:{label:string;tone:Tone;icon:React.ElementType;jobs:any[];tenant:string;note?:string;loading?:boolean;failed?:boolean;testId:string}) {
  return <section className="tp-col" data-tone={tone} aria-label={label} data-testid={testId}>
    <h2 className="tp-col-head"><span className="tp-dot"><Icon className="h-4 w-4 text-[color:var(--tp-blue)]"/></span>{label}<span className="tp-pill" data-tone="slate">{loading||failed?"–":jobs.length}</span></h2>
    {note&&<p className="tp-col-note">{note}</p>}
    {loading?<div className="space-y-2"><div className="tp-skel h-24"/><div className="tp-skel h-24"/></div>
      :failed?<p className="tp-empty">Could not load. Use Retry above.</p>:jobs.length?jobs.map(j=><BoardCard key={j.id} job={j} tenant={tenant}/>):<p className="tp-empty">Nothing here right now.</p>}
  </section>;
}

function JobBoard({tenant,expressJobs=false}:{tenant:string;expressJobs?:boolean}) {
  const [search,setSearch]=useState(""),[view,setView]=useState<"active"|"history">("active"),[page,setPage]=useState(1);
  const result=useQuery({queryKey:["technician-jobs",getSession()?.email,getSession()?.tenantId,tenant,expressJobs,view,page,search],
    queryFn:()=>request(`jobs?view=${view}&page=${page}&limit=50&search=${encodeURIComponent(search)}${view==="active"?`&type=${expressJobs?"express_job":"service_job"}`:""}`,tenant),refetchInterval:15000});
  // Supplementary: personally completed work, without a delivery workflow for technicians.
  const done=useQuery({queryKey:["technician-jobs",getSession()?.email,getSession()?.tenantId,tenant,expressJobs,"history",1,search],
    queryFn:()=>request(`jobs?view=history&page=1&limit=50&search=${encodeURIComponent(search)}`,tenant),refetchInterval:15000,enabled:view==="active"});
  const rows:any[]=result.data?.data||[];
  const doneRows:any[]=(done.data?.data||[]).filter((j:any)=>expressJobs?j.type==="express_job":j.type==="service_job"||!j.type);
  const stages:[string,string,Tone,React.ElementType][]=expressJobs?[["waiting","Checked-in","blue",ClipboardList],["on_hold","Inspection","amber",Wrench]]:[["on_hold","Inspection","blue",ClipboardList],["approved","Approved Jobs","blue",CheckCircle2],["in_progress","Work Started","amber",Wrench]];
  const pages=result.data?Math.ceil(result.data.total/50):1;
  const doneNote="Completed by you · latest 50";
  return <section className="tech-portal space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="tp-title" data-testid="text-page-title">{expressJobs?"Express":"Job Cards"}</h1>
      {expressJobs&&<Link href={`/express-jobs/history?tenant=${encodeURIComponent(tenant)}`} className="tp-link inline-flex items-center gap-1.5 text-sm" data-testid="link-express-history"><History className="h-4 w-4"/>Previous Express history</Link>}
    </div>
    <Tabs value={view} onValueChange={v=>{setView(v as "active"|"history");setPage(1);}} className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <TabsList aria-label="Job view" className="tp-tabs h-auto justify-start bg-transparent p-0 text-inherit">
        <TabsTrigger value="active" className="tp-tab" data-testid="tab-assigned">Assigned to me{view==="active"&&result.data&&<span className="tp-count">{result.data.total}</span>}</TabsTrigger>
        <TabsTrigger value="history" className="tp-tab" data-testid="tab-history">Completed History</TabsTrigger>
      </TabsList>
      <span className="inline-flex items-center gap-2 rounded-lg border border-[color:var(--tp-line)] bg-white px-3 py-2 text-[13px] font-medium" data-testid="text-date-range"><CalendarDays className="h-4 w-4"/>All dates</span>
    </div>
    {(["active","history"] as const).map(v=><TabsContent key={v} value={v} className="mt-0 space-y-5">
    <p className="text-[13px] text-[color:var(--tp-muted)]">{view==="history"?"All Job Cards and Express work you completed, including older and delivered jobs.":"Only jobs currently assigned to you are shown. Work Done lists work you personally completed."}</p>
    <div className="relative max-w-xl"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--tp-muted)]"/>
      <Input aria-label="Search job cards" data-testid="input-search" className="h-11 bg-white pl-9" placeholder="Search reference, customer, vehicle or issue…" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/></div>
    {result.error&&<LoadState query={result}/>}
    {view==="active"&&done.error&&<div role="alert" className="tp-banner" data-tone="amber" data-testid="alert-completed-columns"><Info className="h-4 w-4 mt-0.5 shrink-0"/><div className="flex-1"><p>Work Done could not be refreshed{done.data?" — showing the last loaded results":""}. {(done.error as Error).message}</p>
      <Button className="mt-2" size="sm" variant="outline" disabled={done.isFetching} onClick={()=>done.refetch()} data-testid="button-retry-completed">Retry</Button></div></div>}
    {view==="active"?<div className="tp-board-scroll"><div className="tp-board" style={{gridTemplateColumns:`repeat(${expressJobs?3:4}, minmax(250px, 1fr))`}}>
      {stages.map(([stage,label,tone,Icon])=><Column key={stage} label={label} tone={tone} icon={Icon} tenant={tenant} loading={result.isLoading} testId={`column-${stage}`}
        jobs={rows.filter((j:any)=>(expressJobs?j.status:j.technician_stage)===stage)}/>)}
      <Column label="Work Done" tone="green" icon={CheckCircle2} tenant={tenant} note={doneNote} loading={done.isLoading} failed={!!done.error&&!done.data} testId="column-work-done" jobs={doneRows.filter(j=>["completed","invoiced","paid"].includes(j.status))}/>
    </div></div>
    :result.isLoading?<LoadState query={result}/>
    :rows.length>0&&<div className="tp-table-wrap"><table className="tp-table" data-testid="table-history">
      <thead><tr><th scope="col">Job Card</th><th scope="col">Customer &amp; Vehicle</th><th scope="col">Work Summary</th><th scope="col">Completed On</th><th scope="col"><span className="sr-only">Open</span></th></tr></thead>
      <tbody>{rows.map((job:any)=>{const [l,t]=statusPill(job);return <tr key={job.id} data-testid={`row-job-${job.id}`}>
        <td><p className="tp-mono font-bold">{job.ref}</p><div className="mt-1 flex flex-wrap gap-1"><Pill label={l} tone={t}/>{job.type!=="service_job"&&<Pill label={typeLabel(job.type)} tone="slate"/>}</div></td>
        <td><p className="font-semibold">{job.client_name||"Customer"}</p><p className="tp-meta mt-0.5"><CarBrandLogo make={makeOf(job)} size={15}/><span>{carLine(job)}</span></p></td>
        <td>{job.technician_note?<span className="line-clamp-2">{job.technician_note}</span>:<Link href={jobHref(job,tenant)} className="tp-link text-[13px]">{job.type==="service_job"?"View completion report":"View work notes"}</Link>}</td>
        <td className="whitespace-nowrap text-[color:var(--tp-muted)]">{fmt(job.completed_at)}</td>
        <td><Link href={jobHref(job,tenant)} className="tp-icon-btn" aria-label={`Open ${job.ref}`} data-testid={`link-open-${job.id}`}><Eye className="h-4 w-4"/></Link></td>
      </tr>;})}</tbody></table></div>}
    {result.data?.total===0&&<p className="tp-empty" data-testid="text-empty">{view==="history"?"No completed jobs found.":"No assigned jobs found."}</p>}
    {result.data&&result.data.total>50&&<div className="flex flex-wrap items-center gap-3">
      <Button variant="outline" disabled={page===1||result.isFetching} onClick={()=>setPage(p=>p-1)} data-testid="button-prev-page">Previous</Button>
      <span className="text-sm">Page {page} of {pages} · {result.data.total} jobs</span>
      <Button variant="outline" disabled={page*50>=result.data.total||result.isFetching} onClick={()=>setPage(p=>p+1)} data-testid="button-next-page">Next</Button>
    </div>}
    </TabsContent>)}
    </Tabs>
  </section>;
}

function JobView({tenant,id}:{tenant:string;id:string}) {
  const qc=useQueryClient();
  const [workNote,setWorkNote]=useState("");
  const [description,setDescription]=useState(""),[qty,setQty]=useState("1"),[selected,setSelected]=useState("");
  const [returnOpen,setReturnOpen]=useState(false),[reason,setReason]=useState("");
  const [completeOpen,setCompleteOpen]=useState(false),[submitOpen,setSubmitOpen]=useState(false),[findings,setFindings]=useState<string|null>(null),[estHours,setEstHours]=useState("");
  const result=useQuery({queryKey:["technician-job",getSession()?.email,getSession()?.tenantId,tenant,id],queryFn:()=>request(`jobs/${id}`,tenant),refetchInterval:15000});
  const catalog=useQuery({queryKey:["technician-catalog",tenant],queryFn:()=>request("settings/catalog",tenant)});
  const mutation=useMutation({mutationFn:({action,body}:{action:string;body:unknown})=>request(`jobs/${id}/${action}`,tenant,body),
    onSuccess:(_data,variables)=>{qc.invalidateQueries({queryKey:["technician-job"]});qc.invalidateQueries({queryKey:["technician-jobs"]});qc.invalidateQueries({queryKey:["job-report"]});setDescription("");setSelected("");setQty("1");setReturnOpen(false);setReason("");setCompleteOpen(false);setSubmitOpen(false);if(variables.action==="inspection/submit")setFindings(null);setEstHours("");setWorkNote("");
      toast.success((variables.body as any)?.status==="completed"?"Work completed."
        :variables.action==="inspection/start"?"Inspection started. The timer is running."
        :variables.action==="inspection/submit"?"Findings submitted to the Admin and Owner for the quotation.":"Saved");},
    onError:(error:Error)=>{toast.error(error.message);qc.invalidateQueries({queryKey:["technician-job"]});}});
  const saveSummary=useMutation({
    mutationFn:(summary:string)=>request(`jobs/${id}/inspection-summary`,tenant,{summary},"PUT"),
    onSuccess:({summary})=>{
      qc.setQueryData(["technician-job",getSession()?.email,getSession()?.tenantId,tenant,id],(previous:any)=>previous?{...previous,inspectionSummary:summary}:previous);
      setFindings(null);
      qc.invalidateQueries({queryKey:["technician-job"]});
      qc.invalidateQueries({queryKey:["job",id]});
      qc.invalidateQueries({queryKey:["quotation"]});
      toast.success("Inspection note saved to the Job Card and quotation Notes.");
    },
    onError:(error:Error)=>toast.error(error.message),
  });
  const data=result.data,job=data?.job;
  if(result.error||!job)return <section className="tech-portal space-y-4"><Link href={`/jobs?tenant=${encodeURIComponent(tenant)}`} className="tp-link inline-flex items-center gap-1.5 text-sm"><ArrowLeft className="h-4 w-4"/>Back to Job Cards</Link>
    {result.isLoading?<div className="space-y-3"><div className="tp-skel h-10 w-64"/><div className="tp-skel h-40"/><div className="tp-skel h-56"/></div>:<LoadState query={result}/>}</section>;
  const inspection=job.technician_stage==="on_hold",locked=!!data.inspection_locked,finished=job.technician_stage==="completed",readOnly=!!data.read_only;
  const inspectionStatus=data.inspection_status as "not_started"|"running"|"submitted"|null;
  const expressJob=job.type==="express_job";
  const canEdit=inspection&&!locked&&!readOnly&&(expressJob?data.check_in_complete:inspectionStatus==="running"), back=expressJob?"express-jobs":job.type==="quick_repair"?"express-jobs/history":"jobs";
  const findingsText=findings??data.inspectionSummary??"";
  const stageLabel=expressJob ? job.status === "delivered" ? "Delivered" : ["completed","invoiced","paid"].includes(job.status) ? "Work Done" : "Checked-in" : finished?"Work Completed":inspectionStatus==="submitted"?"Findings submitted":inspection?"Inspection":"Work Started";
  const stageTone:Tone=stageLabel==="Work Started"?"amber":["Work Done","Work Completed"].includes(stageLabel)?"green":stageLabel==="Delivered"?"slate":"blue";
  const partsList=<>{data.parts.length===0&&<p className="text-sm text-[color:var(--tp-muted)]">No services or parts added.</p>}
    {data.parts.map((part:any)=><div key={part.id} className="flex justify-between gap-3 border-b border-[color:var(--tp-line)] py-2.5 text-[13.5px] last:border-0" data-testid={`row-part-${part.id}`}><span className="flex items-center gap-2"><Wrench className="h-4 w-4 shrink-0 text-[color:var(--tp-muted)]"/>{part.description}{part.part_number&&` · ${part.part_number}`}</span><span className="tp-mono whitespace-nowrap">Qty {part.qty}</span></div>)}</>;
  return <section className="tech-portal space-y-5 max-w-6xl">
    {data.inspection_manual && <p role="status" className="tp-banner" data-tone="slate">An Admin or Owner is completing this inspection manually. The inspection is read-only.</p>}
    <Link href={`/${back}?tenant=${encodeURIComponent(tenant)}`} className="tp-link inline-flex items-center gap-1.5 text-sm" data-testid="link-back"><ArrowLeft className="h-4 w-4"/>Back to {expressJob?"Express":job.type==="quick_repair"?"previous Express history":"Job Cards"}</Link>
    <div className="flex flex-wrap items-center gap-3"><h1 className="tp-title tp-mono" data-testid="text-job-ref">{job.ref}</h1><Pill label={stageLabel} tone={stageTone} testId="status-stage"/></div>

    <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
      <article className="tp-panel grid gap-5 sm:grid-cols-[1fr_200px] items-center">
        <div className="space-y-2.5 min-w-0">
          <h2 className="flex items-center gap-2 text-[17px] font-bold"><User className="h-4 w-4 text-[color:var(--tp-muted)]"/>{job.client_name}</h2>
          <p className="tp-meta text-[13.5px]"><CarBrandLogo make={makeOf(job)} size={18}/><span>{vehicle(job)}</span></p>
          {job.scheduled_date&&<p className="tp-meta"><CalendarDays className="h-4 w-4"/><span>{job.scheduled_date}</span></p>}
          {job.bay&&<p className="tp-meta"><MapPin className="h-4 w-4"/><span>Bay {job.bay}</span></p>}
          <p className="rounded-lg bg-[color:var(--tp-paper)] p-3 text-[13.5px]"><span className="block text-[11px] font-semibold uppercase tracking-wider text-[color:var(--tp-muted)]">Customer request</span>{job.customer_concern||"No customer request recorded"}</p>
        </div>
        <div className="tp-logo-box h-36 sm:h-40"><CarBrandLogo make={makeOf(job)} size={96} className="text-[color:var(--tp-muted)]"/></div>
      </article>
      <div className="tp-panel flex flex-col gap-2.5 justify-center">
        {!expressJob&&inspection&&!readOnly&&!locked&&inspectionStatus==="not_started"&&<Button className="h-11" data-testid="button-start-inspection" disabled={mutation.isPending} onClick={()=>mutation.mutate({action:"inspection/start",body:{expected_status:job.status}})}><Play className="h-4 w-4"/>Start Inspection</Button>}
        {inspection&&!readOnly&&!locked&&inspectionStatus==="running"&&!expressJob&&<Button className="h-11" data-testid="button-submit-findings" disabled={mutation.isPending||saveSummary.isPending} onClick={()=>setSubmitOpen(true)}>Stop &amp; submit findings</Button>}
        {expressJob&&["waiting","on_hold"].includes(job.status)&&!readOnly&&<Button className="h-11" data-testid="button-complete-express" disabled={!data.check_in_complete||!data.parts.length||mutation.isPending} onClick={()=>mutation.mutate({action:"status",body:{status:"completed",expected_status:job.status}})}>Complete Job</Button>}
        {!expressJob&&inspection&&!readOnly&&(locked||inspectionStatus!=="not_started"&&inspectionStatus!=="running")&&<Button className="h-11" data-testid="button-start-work" disabled={!data.can_start||mutation.isPending} onClick={()=>mutation.mutate({action:"status",body:{status:"in_progress",expected_status:job.status}})}><Play className="h-4 w-4"/>Start the Work</Button>}
        {!inspection&&!finished&&!readOnly&&<>
          <Button className="h-11" data-testid="button-job-completed" disabled={mutation.isPending||job.status!=="in_progress"} onClick={()=>setCompleteOpen(true)}>Job completed</Button>
          <Button className="h-11" variant="outline" data-testid="button-return-inspection" disabled={mutation.isPending} onClick={()=>setReturnOpen(true)}>Return to Inspection</Button>
        </>}
        {!expressJob&&(finished||readOnly)&&<Button className="h-11" variant="outline" data-testid="button-completion-report" onClick={()=>setCompleteOpen(true)}>Job Completion Report</Button>}
        {readOnly&&!data.inspection_manual&&<p className="text-[12.5px] text-[color:var(--tp-muted)]">{expressJob ? "Read-only Express work history." : "Read-only job history. Your work reports remain available here."}</p>}
        {!expressJob&&inspection&&!readOnly&&!locked&&inspectionStatus==="not_started"&&<p className="text-[12.5px] text-[color:var(--tp-muted)]">Press Start Inspection to begin the timer, then add your findings and the services and parts the vehicle needs.</p>}
        {!expressJob&&inspection&&!data.can_start&&!readOnly&&(locked||!inspectionStatus)&&<p className="text-[12.5px] text-[color:var(--tp-muted)]">Customer approval is required before work can start.</p>}
      </div>
    </div>

    {locked&&<p role="status" className="tp-banner" data-tone="slate"><Info className="h-4 w-4 mt-0.5 shrink-0"/>Inspection approved. Only an Admin or Owner can change inspection notes, services or parts.</p>}
    {!readOnly&&job.status==="qc"&&locked&&<p role="status" className="tp-banner" data-tone="blue"><Info className="h-4 w-4 mt-0.5 shrink-0"/>
      {data.work_dispatched ? "Approved work has been sent to you. Press Start the Work when you begin; your timer will start then." : "Waiting for the workshop to send the approved work to you."}</p>}
    {inspection&&!readOnly&&inspectionStatus==="running"&&<p role="status" className="tp-banner" data-tone="blue"><Info className="h-4 w-4 mt-0.5 shrink-0"/>{expressJob?"Record services, parts and notes, then click Complete Job. The items will be used for the invoice.":"Inspection in progress. Add findings, services and parts, then stop and submit them for the quotation."}</p>}
    {inspectionStatus==="submitted"&&!locked&&<p role="status" className="tp-banner" data-tone="blue"><Info className="h-4 w-4 mt-0.5 shrink-0"/>Findings submitted. The Admin or Owner is preparing the quotation; work can start after the customer approves it.</p>}
    {expressJob&&!data.check_in_complete&&!readOnly&&<p className="tp-banner" data-tone="amber"><Info className="h-4 w-4 mt-0.5 shrink-0"/>Ask an Admin or Owner to complete vehicle check-in before recording work.</p>}

    <article className="tp-panel space-y-4" data-testid="panel-timers">
      <h2 className="font-bold">Timers</h2>
      <JobWorkTimer logs={data.timeLogs} variant="timers" includeInspection={!expressJob}/>
    </article>
    <article className="tp-panel space-y-4" data-testid="panel-services-parts">
      <h2 className="font-bold">Services &amp; Parts ({data.parts.length})</h2>
      {partsList}
      {canEdit&&<form onSubmit={e=>{e.preventDefault();mutation.mutate({action:"parts",body:{description,qty:Number(qty),...(selected?{catalog_item_id:selected}:{})}});}} className="grid gap-3 rounded-lg bg-[color:var(--tp-paper)] p-4 sm:grid-cols-[1fr_1fr_120px_auto] sm:items-end">
        <label className="block text-sm font-medium">Choose a service or part
          <select data-testid="select-catalog" className="mt-1 block h-10 w-full rounded-md border bg-white px-2" value={selected} onChange={e=>{setSelected(e.target.value);setDescription((catalog.data?.items||[]).find((i:any)=>i.id===e.target.value)?.name||"");}}>
            <option value="">Custom service or part</option>{(catalog.data?.items||[]).map((item:any)=><option key={item.id} value={item.id}>{item.type==="part"?"Part":"Service"} · {item.name}</option>)}
          </select></label>
        <Input className="h-10 bg-white" data-testid="input-part-description" aria-label="Service or part description" placeholder="Service or part description" required maxLength={500} value={description} disabled={!!selected} onChange={e=>setDescription(e.target.value)}/>
        <Input className="h-10 bg-white" data-testid="input-part-qty" aria-label="Quantity" type="number" min="0.01" max="99999" step="0.01" required value={qty} onChange={e=>setQty(e.target.value)}/>
        <Button className="h-10" data-testid="button-add-part" disabled={mutation.isPending||!description.trim()}>Add service / part</Button>
      </form>}
    </article>
    <article className="tp-panel space-y-4" data-testid="panel-findings">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold">Findings</h2>
        {canEdit&&!expressJob&&<InspectionAiWriter jobId={id} tenant={tenant} text={findingsText} onChange={setFindings} disabled={mutation.isPending||saveSummary.isPending}/>}
      </div>
      {!expressJob&&canEdit?<div className="space-y-3">
        <Textarea aria-label="Inspection summary" data-testid="input-inline-findings" rows={4} maxLength={5000} value={findingsText}
          disabled={mutation.isPending||saveSummary.isPending} onChange={e=>setFindings(e.target.value)} placeholder="Write findings or use Write with AI…"/>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">Review before saving. Saved findings appear in Job Card notes and quotation Notes.</p>
          <Button variant="outline" data-testid="button-save-inspection-note" disabled={mutation.isPending||saveSummary.isPending||!findingsText.trim()||findingsText.trim()===(data.inspectionSummary??"").trim()}
            onClick={()=>saveSummary.mutate(findingsText.trim())}>{saveSummary.isPending?"Saving…":"Save inspection note"}</Button>
        </div>
      </div>:data.inspectionSummary?<p className="whitespace-pre-wrap text-[13.5px]">{data.inspectionSummary}</p>
        :<p className="text-sm text-[color:var(--tp-muted)]">{expressJob?"Record findings in the work notes below.":"No inspection findings recorded yet."}</p>}
      <div className="space-y-2"><h3 className="text-sm font-semibold">{expressJob?"Work notes":"Technician notes"}</h3>
        {(data.techNotes||[]).length===0?<p className="text-sm text-[color:var(--tp-muted)]">No technician notes recorded.</p>
          :(data.techNotes||[]).map((entry:any)=><p key={entry.id} className="text-sm whitespace-pre-wrap border-b border-[color:var(--tp-line)] pb-2 last:border-0">{entry.note}</p>)}
      </div>
      {expressJob&&canEdit&&<>
        <Textarea className="bg-white" data-testid="input-work-note" aria-label="Express work note" placeholder="Add an optional note about the work…" value={workNote} onChange={e=>setWorkNote(e.target.value)} maxLength={5000}/>
        <Button variant="outline" data-testid="button-save-note" disabled={!workNote.trim()||mutation.isPending} onClick={()=>mutation.mutate({action:"notes",body:{note:workNote.trim()}})}>Save Note</Button>
      </>}
    </article>
    <article className="tp-panel space-y-4" data-testid="panel-time-logs">
      <h2 className="font-bold">Time Logs</h2>
      <JobWorkTimer logs={data.timeLogs} variant="logs"/>
    </article>
    {!expressJob&&<article className="tp-panel space-y-3"><h2 className="font-bold">Work reports</h2>
      <p className="text-sm text-[color:var(--tp-muted)]">Shared with Admin and Owner and included on the customer invoice.</p>
      {(data.reportNotes||[]).length===0&&<p className="tp-empty">No work reports yet.{(finished||readOnly)&&" Open the Job Completion Report to view the submitted report."}</p>}
      {(data.reportNotes||[]).map((n:any)=><div key={n.id} className="border-b border-[color:var(--tp-line)] py-2 last:border-0"><p className="whitespace-pre-wrap">{n.note}</p><p className="text-xs text-[color:var(--tp-muted)]">{n.created_by_name} · {new Date(n.created_at).toLocaleString()}</p></div>)}
    </article>}

    <Dialog open={submitOpen} onOpenChange={setSubmitOpen}><DialogContent className="w-[calc(100%-2rem)] max-h-[90dvh] overflow-y-auto rounded-lg"><DialogHeader><DialogTitle>Stop inspection and submit findings?</DialogTitle><DialogDescription>The timer stops and your findings, services and parts go to the Admin and Owner to prepare the customer quotation.</DialogDescription></DialogHeader>
      {data.parts.length===0?<p role="alert" className="rounded-lg border p-3 text-sm">Add at least one service or part the vehicle needs before submitting.</p>
        :<p className="text-sm">{data.parts.length} service{data.parts.length===1?"":"s"} / part{data.parts.length===1?"":"s"} will be included.</p>}
      <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium">Inspection findings</span>
        <InspectionAiWriter jobId={id} tenant={tenant} text={findingsText} onChange={setFindings} disabled={mutation.isPending} />
      </div>
      <Textarea aria-label="Inspection findings" data-testid="input-findings" placeholder="Summarise what you found…" value={findingsText} onChange={e=>setFindings(e.target.value)} maxLength={5000}/>
      <p className="text-xs text-muted-foreground">Review this text before submitting. It will be saved to Job Card notes and quotation Notes.</p>
      <label className="block text-sm font-medium">Estimated time to complete the job (hours)
        <Input aria-label="Estimated time to complete the job in hours" data-testid="input-estimated-hours" className="mt-1" type="number" inputMode="decimal" min="0.25" max="999" step="0.25" placeholder="e.g. 2.5" value={estHours} onChange={e=>setEstHours(e.target.value)}/>
        <span className="block text-xs font-normal text-muted-foreground mt-1">In quarter hours, e.g. 0.5 = 30 minutes.</span>
      </label>
      {(()=>{const h=Number(estHours),hoursOk=estHours.trim()!==""&&h>=0.25&&h<=999&&Number.isInteger(h*4);return <>
        {estHours.trim()!==""&&!hoursOk&&<p role="alert" className="text-sm text-red-600">Enter hours from 0.25 to 999 in quarter-hour steps.</p>}
        <Button data-testid="button-confirm-submit" disabled={!findingsText.trim()||!hoursOk||data.parts.length===0||mutation.isPending} onClick={()=>mutation.mutate({action:"inspection/submit",body:{findings:findingsText,estimated_hours:h,expected_status:job.status}})}>Stop timer &amp; submit</Button></>;})()}
    </DialogContent></Dialog>
    <Dialog open={returnOpen} onOpenChange={setReturnOpen}><DialogContent className="w-[calc(100%-2rem)] max-h-[90dvh] overflow-y-auto rounded-lg"><DialogHeader><DialogTitle>Return to Inspection?</DialogTitle><DialogDescription>Your name and reason will be recorded. An approved inspection remains locked for technicians.</DialogDescription></DialogHeader>
      <Textarea aria-label="Reason for returning to Inspection" data-testid="input-return-reason" placeholder="Reason for returning…" value={reason} onChange={e=>setReason(e.target.value)}/>
      <Button data-testid="button-confirm-return" disabled={!reason.trim()||mutation.isPending} onClick={()=>mutation.mutate({action:"status",body:{status:"on_hold",reason,confirmed:true,expected_status:job.status}})}>Confirm return to Inspection</Button>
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
