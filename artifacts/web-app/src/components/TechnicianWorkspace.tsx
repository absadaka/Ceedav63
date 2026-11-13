import { useState } from "react";
import { Link, useLocation } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { getTenantSlug } from "@/lib/tenant";
import { getSession } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
function BookingView({tenant}:{tenant:string}) {
  const [search,setSearch]=useState("");
  const result=useQuery({queryKey:["technician-bookings",getSession()?.tenantId,tenant],queryFn:()=>request("bookings",tenant),refetchInterval:30000});
  return <section className="space-y-5"><h1 className="page-title">Bookings</h1>
    <p className="text-sm text-muted-foreground">Read-only appointments. Customer contact details are not shared with technicians.</p>
    <Input aria-label="Search bookings" placeholder="Search customer, vehicle or request…" value={search} onChange={e=>setSearch(e.target.value)} />
    <LoadState query={result} />
    <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">{(result.data?.rows||[]).filter((r:any)=>[r.client_name,vehicle(r),r.notes].join(" ").toLowerCase().includes(search.toLowerCase())).map((row:any)=>
      <article key={row.id} className="rounded-xl border bg-background p-5 space-y-2">
        <h2 className="font-semibold">{row.client_name||"Customer"}</h2><p>{vehicle(row)||"Vehicle not specified"}</p>
        <p className="text-sm">{row.notes||"No customer request recorded"}</p>
        <p className="text-sm text-muted-foreground">{new Date(row.scheduled_at).toLocaleString()} · {row.duration_minutes} minutes</p>
      </article>)}</div>
    {result.data?.rows?.length===0&&<p>No bookings found.</p>}
  </section>;
}
function LoadState({query}:{query:any}) {
  if(query.isLoading)return <p>Loading…</p>;
  if(query.error)return <div role="alert" className="rounded-lg border p-4"><p>{query.error.message}</p><Button variant="outline" onClick={()=>query.refetch()}>Retry</Button></div>;
  return null;
}
function JobBoard({tenant}:{tenant:string}) {
  const [search,setSearch]=useState("");
  const result=useQuery({queryKey:["technician-jobs",getSession()?.tenantId,tenant],queryFn:()=>request("jobs",tenant),refetchInterval:30000});
  return <section className="space-y-5"><h1 className="page-title">Job Cards</h1>
    <Input aria-label="Search job cards" placeholder="Search customer, vehicle or issue…" value={search} onChange={e=>setSearch(e.target.value)} />
    <LoadState query={result}/>
    <div className="grid md:grid-cols-2 gap-5">{[["on_hold","Inspection"],["in_progress","Work Started"]].map(([stage,label])=>
      <section key={stage} className="rounded-xl bg-muted/40 p-4 space-y-3"><h2 className="font-semibold">{label}</h2>
        {(result.data?.data||[]).filter((j:any)=>j.technician_stage===stage&&[j.ref,j.client_name,vehicle(j),j.customer_concern].join(" ").toLowerCase().includes(search.toLowerCase())).map((job:any)=>
          <Link key={job.id} href={`/jobs/${job.id}?tenant=${encodeURIComponent(tenant)}`} className="block rounded-lg border bg-background p-4 space-y-1 hover:border-primary">
            <p className="text-sm font-mono">{job.ref}</p><h3 className="font-semibold">{job.client_name||"Customer"}</h3>
            <p className="text-sm">{vehicle(job)}</p><p className="text-sm text-muted-foreground">{job.customer_concern}</p>
          </Link>)}
      </section>)}</div></section>;
}
function JobView({tenant,id}:{tenant:string;id:string}) {
  const qc=useQueryClient();
  const [note,setNote]=useState(""),[description,setDescription]=useState(""),[qty,setQty]=useState("1"),[selected,setSelected]=useState("");
  const [returnOpen,setReturnOpen]=useState(false),[reason,setReason]=useState("");
  const result=useQuery({queryKey:["technician-job",getSession()?.tenantId,tenant,id],queryFn:()=>request(`jobs/${id}`,tenant),refetchInterval:15000});
  const catalog=useQuery({queryKey:["technician-catalog",tenant],queryFn:()=>request("settings/catalog",tenant)});
  const mutation=useMutation({mutationFn:({action,body}:{action:string;body:unknown})=>request(`jobs/${id}/${action}`,tenant,body),
    onSuccess:()=>{qc.invalidateQueries({queryKey:["technician-job"]});qc.invalidateQueries({queryKey:["technician-jobs"]});setNote("");setDescription("");setSelected("");setQty("1");setReturnOpen(false);setReason("");toast.success("Saved");},
    onError:(error:Error)=>{toast.error(error.message);qc.invalidateQueries({queryKey:["technician-job"]});}});
  const data=result.data,job=data?.job;
  if(!job)return <><Link href="/jobs">Back to Job Cards</Link><LoadState query={result}/></>;
  const inspection=job.technician_stage==="on_hold",locked=!!data.inspection_locked;
  const canEdit=inspection&&!locked;
  return <section className="space-y-5 max-w-5xl">
    <Link href={`/jobs?tenant=${encodeURIComponent(tenant)}`} className="text-primary text-sm">Back to Job Cards</Link>
    <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="page-title">{job.ref}</h1><span className="rounded-full bg-muted px-4 py-2">{inspection?"Inspection":"Work Started"}</span></div>
    <article className="rounded-xl border bg-background p-5 space-y-2"><h2 className="font-semibold">{job.client_name}</h2><p>{vehicle(job)}</p><p>{job.customer_concern||"No customer request recorded"}</p>
      {job.scheduled_date&&<p className="text-sm">{job.scheduled_date}</p>}{job.bay&&<p className="text-sm">Bay {job.bay}</p>}</article>
    {locked&&<p role="status" className="rounded-lg border bg-muted p-4">Inspection approved. Only an Admin or Owner can change inspection notes, services or parts.</p>}
    <div className="flex gap-3">
      {inspection&&<Button disabled={!locked||mutation.isPending} onClick={()=>mutation.mutate({action:"status",body:{status:"in_progress",expected_status:job.status}})}>Start the Work</Button>}
      {!inspection&&<Button variant="outline" disabled={mutation.isPending} onClick={()=>setReturnOpen(true)}>Return to Inspection</Button>}
    </div>
    {inspection&&!locked&&<p className="text-sm text-muted-foreground">Customer approval is required before work can start.</p>}
    <article className="rounded-xl border bg-background p-5 space-y-4"><h2 className="font-semibold">Inspection — services and parts</h2>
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
    <article className="rounded-xl border bg-background p-5 space-y-4"><h2 className="font-semibold">Inspection notes</h2>
      {job.technician_note&&<p className="whitespace-pre-wrap">{job.technician_note}</p>}
      {(data.techNotes||[]).map((n:any)=><div key={n.id} className="border-b py-2"><p className="whitespace-pre-wrap">{n.note}</p><p className="text-xs text-muted-foreground">{new Date(n.created_at).toLocaleString()}</p></div>)}
      {canEdit&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();mutation.mutate({action:"notes",body:{note}});}}>
        <Textarea aria-label="Inspection note" placeholder="Add your inspection findings…" value={note} onChange={e=>setNote(e.target.value)} maxLength={5000} required/>
        <Button disabled={mutation.isPending||!note.trim()}>Add note</Button>
      </form>}
    </article>
    <Dialog open={returnOpen} onOpenChange={setReturnOpen}><DialogContent><DialogHeader><DialogTitle>Return to Inspection?</DialogTitle><DialogDescription>Your name and reason will be recorded. An approved inspection remains locked for technicians.</DialogDescription></DialogHeader>
      <Textarea aria-label="Reason for returning to Inspection" placeholder="Reason for returning…" value={reason} onChange={e=>setReason(e.target.value)}/>
      <Button disabled={!reason.trim()||mutation.isPending} onClick={()=>mutation.mutate({action:"status",body:{status:"on_hold",reason,confirmed:true,expected_status:job.status}})}>Confirm return to Inspection</Button>
    </DialogContent></Dialog>
  </section>;
}
export default function TechnicianWorkspace() {
  const [location]=useLocation(),tenant=getTenantSlug();
  if(location.startsWith("/bookings"))return <BookingView tenant={tenant}/>;
  const id=location.split("/").filter(Boolean)[1];
  return id?<JobView key={id} tenant={tenant} id={id}/>:<JobBoard tenant={tenant}/>;
}
