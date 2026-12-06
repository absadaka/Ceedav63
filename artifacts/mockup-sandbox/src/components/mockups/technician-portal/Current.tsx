import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import "./_group.css";

// Source: TechnicianWorkspace.tsx JobBoard, extracted without redesign.
// Router/auth/network boundaries are replaced with fictional, local fixtures.
const EXPRESS_CARD_CLASS = "bg-white border-[#ffb78f] hover:border-[#FF5C00] dark:bg-card dark:border-orange-700 dark:hover:border-[#FF5C00]";
const fixtures = [
  { id: "sample-inspection", ref: "JC-2026-0042", type: "service_job", technician_stage: "on_hold", client_name: "Sample customer", make: "BMW", model: "X6", plate_number: "DEMO", year: "2023", color: "Black", customer_concern: "Inspect brakes and steering" },
  { id: "sample-work", ref: "JC-2026-0041", type: "service_job", technician_stage: "in_progress", client_name: "Example customer", make: "Mercedes-Benz", model: "GLE", year: "2022", color: "Silver", customer_concern: "Scheduled maintenance" },
];
const getSession = () => ({ email: "technician@example.invalid", tenantId: "fictional" });
const request = async (_path: string, _tenant: string) => ({ data: fixtures, total: fixtures.length });
function useQuery(_options: unknown): any { return { data: { data: fixtures, total: fixtures.length }, isFetching: false, isLoading: false, refetch() {} }; }
function Link({ children, className }: any) { return <a href="#" onClick={e => e.preventDefault()} className={className}>{children}</a>; }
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
export function Current() {
  return <div className="technician-current min-h-screen p-6"><JobBoard tenant="fictional" /></div>;
}
