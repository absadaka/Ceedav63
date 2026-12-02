import { useEffect, useState } from "react";
import { Link, useParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, LockKeyhole } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getTenantSlug } from "@/lib/tenant";
import { getSession } from "@/hooks/useAuth";
import { statusLabel } from "@/lib/status";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
async function load(path: string, tenant: string, signal: AbortSignal) {
  const response = await fetch(`${API}/api/${path}${path.includes("?") ? "&" : "?"}tenant=${encodeURIComponent(tenant)}`, { signal });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "History could not be loaded. Please retry.");
  return body;
}
function ReadState({ query }: { query: { isLoading: boolean; error: Error | null; refetch: () => unknown } }) {
  if (query.isLoading) return <p className="p-5 text-muted-foreground">Loading history…</p>;
  if (query.error) return <div role="alert" className="rounded-xl border p-5 space-y-3"><p>{query.error.message}</p><Button variant="outline" onClick={() => query.refetch()}>Retry</Button></div>;
  return null;
}
const date = (value: string | null) => value ? new Date(value).toLocaleString() : "—";
const money = (value: string | number) => Number(value ?? 0).toFixed(2);
const historyStageLabel = (status: string) => ({
  new: "New", waiting: "Checked-in", on_hold: "Inspection", qc: "Estimation",
  in_progress: "Work Started", waiting_parts: "Waiting for Parts", completed: "Work Done",
  invoiced: "Invoiced", paid: "Paid", delivered: "Delivered", cancelled: "Cancelled",
} as Record<string, string>)[status] || statusLabel(status);

function SavedReportPhoto({ reportId, photo, tenant }: { reportId: string; photo: any; tenant: string }) {
  const [url, setUrl] = useState("");
  const result = useQuery({
    queryKey: ["express-history-photo", tenant, reportId, photo.asset_id],
    queryFn: async ({signal}) => {
      const response = await fetch(`${API}/api/job-reports/${reportId}/assets/${photo.asset_id}?tenant=${encodeURIComponent(tenant)}`, {signal});
      if (!response.ok) throw new Error("Saved report photo could not be loaded.");
      return response.blob();
    },
  });
  useEffect(() => {
    if (!result.data) return;
    const source = URL.createObjectURL(result.data); setUrl(source);
    return () => URL.revokeObjectURL(source);
  }, [result.data]);
  return <figure className="rounded-lg border p-3"><ReadState query={result} />{url && <img src={url} alt={photo.caption || photo.label} className="max-h-72 w-full object-contain" />}<figcaption className="mt-2 text-xs">{photo.label} · {photo.caption}{photo.annotation && ` · ${photo.annotation}`}</figcaption></figure>;
}

function SavedInvoice({ invoice, tenant }: { invoice: any; tenant: string }) {
  const [expanded, setExpanded] = useState(false);
  const result = useQuery({
    queryKey: ["express-history-invoice", tenant, invoice.id],
    queryFn: ({ signal }) => load(`invoices/${invoice.id}`, tenant, signal),
    enabled: expanded,
  });
  return <article className="rounded-lg border p-4 space-y-3">
    <div className="flex flex-wrap justify-between gap-3"><div><h3 className="font-semibold">{invoice.ref}</h3><p className="text-sm text-muted-foreground">Status: {invoice.status} · Total: {money(invoice.total)} · Paid: {money(invoice.paid_amount)}</p></div>
      <Button variant="outline" onClick={() => setExpanded(!expanded)}>{expanded ? "Hide invoice" : "View saved invoice"}</Button></div>
    {expanded && <><ReadState query={result} />{result.data && <div className="space-y-3">
      {(result.data.lineItems || []).map((line: any) => <div key={line.id} className="flex justify-between gap-4 border-t pt-2 text-sm"><span>{line.description} · Qty {line.qty}</span><span>{money(line.line_total)}</span></div>)}
      <p className="text-sm">Subtotal: {money(result.data.invoice.subtotal)} · Tax: {money(result.data.invoice.tax_amount)} · Total: {money(result.data.invoice.total)}</p>
      {(result.data.payments || []).map((payment: any) => <p key={payment.id} className="text-sm">Payment: {money(payment.amount)} · {payment.method} · {date(payment.paid_at)}</p>)}
    </div>}</>}
  </article>;
}

function HistoryDetail({ id, tenant }: { id: string; tenant: string }) {
  const role = getSession()?.role;
  const result = useQuery({ queryKey: ["express-history-job", tenant, id], queryFn: ({ signal }) => load(`jobs/${id}`, tenant, signal) });
  const reports = useQuery({
    queryKey: ["express-history-reports", tenant, id],
    queryFn: ({ signal }) => load(`job-reports/job/${id}`, tenant, signal),
    enabled: result.data?.job?.type === "quick_repair" && ["owner", "admin", "service_advisor", "technician"].includes(role ?? ""),
  });
  const data = result.data, job = data?.job;
  return <div className="space-y-5">
    <ReadState query={result} />
    {job && job.type !== "quick_repair" && <p role="alert">This record is not previous Express history.</p>}
    {job?.type === "quick_repair" && <>
      <section className="rounded-xl border bg-background p-5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-semibold">{job.ref}</h2><span className="rounded-full border px-3 py-1 text-sm">{historyStageLabel(job.status)}</span></div>
        <p>{job.client_name || "Customer"} · {[job.plate_number, job.make, job.model].filter(Boolean).join(" · ") || "Vehicle not recorded"}</p>
        <p className="text-sm text-muted-foreground">Created {date(job.created_at)} · Mileage: {job.mileage_in ?? "—"} · Bay: {job.bay || "—"}</p>
        <p className="whitespace-pre-wrap">{job.customer_concern || "No customer concern recorded."}</p>
        {job.technician_note && <p className="whitespace-pre-wrap text-sm">{job.technician_note}</p>}
      </section>
      <section className="rounded-xl border bg-background p-5 space-y-3"><h2 className="font-semibold">Saved services and parts</h2>
        {data.parts?.length ? data.parts.map((part: any) => <div key={part.id} className="flex justify-between gap-4 border-t pt-2 text-sm"><span>{part.description}{part.part_number && ` · ${part.part_number}`}</span><span>Qty {part.qty}{role !== "technician" && part.line_total !== undefined ? ` · ${money(part.line_total)}` : ""}</span></div>) : <p className="text-sm text-muted-foreground">No services or parts recorded.</p>}
      </section>
      {role !== "technician" && <section className="rounded-xl border bg-background p-5 space-y-3"><h2 className="font-semibold">Saved invoices</h2>
        {data.invoices?.length ? data.invoices.map((invoice: any) => <SavedInvoice key={invoice.id} invoice={invoice} tenant={tenant} />) : <p className="text-sm text-muted-foreground">No invoice recorded.</p>}
        {data.quotation && <p className="text-sm">Linked quotation: {data.quotation.ref} · {data.quotation.status} · Total: {money(data.quotation.total)}</p>}
        {data.quotation && !!data.quoteLineItems?.length && <details className="rounded-lg border p-4"><summary className="cursor-pointer text-sm font-medium">View saved quotation</summary><div className="mt-3 space-y-2">{data.quoteLineItems.map((line: any) => <p key={line.id} className="text-sm">{line.description} · Qty {line.qty} · {money(line.line_total)}</p>)}</div></details>}
      </section>}
      <section className="rounded-xl border bg-background p-5 space-y-3"><h2 className="font-semibold">Saved reports and notes</h2>
        {reports.isEnabled && <ReadState query={reports} />}
        {reports.data?.report && <article className="space-y-2 rounded-lg border p-4">
          <h3 className="font-medium">Completion report · Version {reports.data.report.version} · {reports.data.report.status}</h3>
          {(reports.data.report.body.tasks || []).map((task: any) => <p key={task.id} className="text-sm">{task.description} · {task.status}{task.reason && ` · ${task.reason}`}</p>)}
          {(reports.data.report.body.parts || []).map((part: any) => <p key={part.id} className="text-sm">{part.name} · {part.quantity} {part.unit} · {part.status}</p>)}
          {(reports.data.report.body.inspections || []).map((inspection: any) => <p key={inspection.id || inspection.name} className="text-sm">{inspection.name} · {inspection.status}{inspection.reading !== null && inspection.reading !== undefined && ` · ${inspection.reading} ${inspection.unit}`}{inspection.comments && ` · ${inspection.comments}`}</p>)}
          {(reports.data.report.body.findings || []).map((finding: any) => <p key={finding.id} className="text-sm">{finding.description} · {finding.severity} · {finding.recommendation} · {finding.timing}</p>)}
          <div className="grid gap-3 sm:grid-cols-2">{(reports.data.report.body.photos || []).map((photo: any) => <SavedReportPhoto key={photo.id} reportId={reports.data.report.id} photo={photo} tenant={tenant} />)}</div>
          <p className="whitespace-pre-wrap text-sm">{reports.data.report.body.comments}</p>
        </article>}
        {[...(data.reportNotes || []), ...(data.techNotes || [])].map((note: any) => <article key={note.id} className="border-t pt-3"><p className="whitespace-pre-wrap text-sm">{note.note}</p><p className="text-xs text-muted-foreground">{date(note.created_at)} {note.created_by_name}</p></article>)}
        {!reports.data?.report && !data.reportNotes?.length && !data.techNotes?.length && <p className="text-sm text-muted-foreground">No saved report or notes.</p>}
      </section>
      {!!data.statusHistory?.length && <section className="rounded-xl border bg-background p-5 space-y-3"><h2 className="font-semibold">Original stage history</h2>{data.statusHistory.map((entry: any) => <p key={entry.id} className="text-sm">{date(entry.created_at)} · {entry.from_status ? `${historyStageLabel(entry.from_status)} → ` : ""}{historyStageLabel(entry.to_status)}{entry.note && ` · ${entry.note}`}</p>)}</section>}
      {!!data.timeLogs?.length && <section className="rounded-xl border bg-background p-5 space-y-3"><h2 className="font-semibold">Saved time logs</h2>{data.timeLogs.map((log: any) => <p key={log.id} className="text-sm">{date(log.started_at)} – {date(log.ended_at)} · {log.minutes ?? "—"} minutes{log.notes && ` · ${log.notes}`}</p>)}</section>}
    </>}
  </div>;
}

export default function ExpressHistoryPage() {
  const { id } = useParams<{ id?: string }>();
  const tenant = getTenantSlug(), suffix = `?tenant=${encodeURIComponent(tenant)}`;
  const [search, setSearch] = useState(""), [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: ["express-history", tenant, page, search],
    queryFn: ({ signal }) => load(`jobs?type=quick_repair&view=archive&limit=50&page=${page}&q=${encodeURIComponent(search)}&search=${encodeURIComponent(search)}`, tenant, signal),
    enabled: !id,
  });
  return <div className="space-y-5">
    <Link href={`${id ? "/express-jobs/history" : "/express-jobs"}${suffix}`} className="inline-flex items-center gap-2 text-sm text-primary"><ArrowLeft className="h-4 w-4" />{id ? "Back to history" : "Back to Express Jobs"}</Link>
    <h1 className="page-title">Express Jobs · Previous Express history</h1>
    <div className="flex items-start gap-3 rounded-xl border bg-muted/30 p-4 text-sm"><LockKeyhole className="h-4 w-4 shrink-0 mt-0.5" /><p>Read-only history. Original stages, invoices and reports are preserved. Use Express Jobs for all new Express work.</p></div>
    {id ? <HistoryDetail id={id} tenant={tenant} /> : <>
      <Input aria-label="Search previous Express history" placeholder="Search previous Express history…" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} />
      <ReadState query={list} />
      {list.data && <div className="overflow-x-auto rounded-xl border bg-background"><table className="w-full text-sm"><thead className="border-b bg-muted/30"><tr>{["Reference", "Customer", "Vehicle", "Original stage", "Created"].map(label => <th key={label} className="p-3 text-left font-medium">{label}</th>)}</tr></thead><tbody>
        {list.data.data.map((job: any) => <tr key={job.id} className="border-b last:border-0"><td className="p-3"><Link className="font-mono text-primary underline" href={`/express-jobs/history/${job.id}${suffix}`}>{job.ref}</Link></td><td className="p-3">{job.client_name || "—"}</td><td className="p-3">{[job.plate_number, job.make, job.model].filter(Boolean).join(" · ") || "—"}</td><td className="p-3">{historyStageLabel(job.status)}</td><td className="p-3">{date(job.created_at)}</td></tr>)}
        {!list.data.data.length && <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">No previous Express records found.</td></tr>}
      </tbody></table></div>}
      {!!list.data?.total && <div className="flex items-center gap-4"><Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-sm">Page {page} of {Math.ceil(list.data.total / 50)}</span><Button variant="outline" disabled={page * 50 >= list.data.total} onClick={() => setPage(page + 1)}>Next</Button></div>}
    </>}
  </div>;
}
