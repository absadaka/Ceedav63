import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, ClipboardCheck, UserRound, Loader2, FileText, Download, Share2, Mail, ShieldCheck, Undo2, PencilLine, Send, History, RefreshCw, AlertCircle } from "lucide-react";
import CarBrandLogo from "@/components/CarBrandLogo";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { getSession } from "@/hooks/useAuth";
import {
  useJobReport, reportKey, reportRequest, reportBlob, submissionErrors, ReportApiError,
  type Envelope, type ReportBody, type ReportStatus,
} from "@/lib/completionReport";
import { TasksSection, PartsSection, InspectionSection, FindingsSection, TONE } from "./ReportSections";
import { PhotosSection, CommentsSection } from "./ReportMedia";

export interface CompletionReportDialogProps { jobId: string; tenant: string; open: boolean; onOpenChange: (open: boolean) => void; onSubmitted?: () => void; embedded?: boolean }

const STATUS_TONE: Record<ReportStatus, string> = { draft: TONE.mute, submitted: "bg-sky-50 text-sky-700 border-sky-200", approved: TONE.good, rejected: TONE.bad };
const STATUS_LABEL: Record<ReportStatus, string> = { draft: "Draft", submitted: "Submitted — awaiting review", approved: "Approved", rejected: "Corrections requested" };

function localErrors(b: ReportBody) {
  const e: string[] = [];
  if (b.tasks.some(t => !t.description.trim())) e.push("Every task needs a description.");
  if (b.parts.some(p => !p.name.trim())) e.push("Every part needs a name.");
  if (b.inspections.some(i => !i.name.trim())) e.push("Every inspection needs a name.");
  if (b.findings.some(f => !f.description.trim())) e.push("Every finding needs a description.");
  return e;
}

function readDraft(key: string): { reportId: string; revision: number; body: ReportBody } | null {
  try {
    const draft = JSON.parse(sessionStorage.getItem(key) || "null");
    if (typeof draft?.reportId !== "string" || !Number.isInteger(draft?.revision) ||
      typeof draft?.body?.comments !== "string" ||
      !["tasks", "parts", "inspections", "findings", "photos"].every(k => Array.isArray(draft.body[k]))) return null;
    return draft;
  } catch { return null; }
}

export function CompletionReportDialog({ jobId, tenant, open, onOpenChange, onSubmitted, embedded = false }: CompletionReportDialogProps) {
  const qc = useQueryClient();
  const q = useJobReport(jobId, tenant, open);
  const env = q.data, report = env?.report ?? null;
  const isExpress = env?.context.job_type === "express_job";
  const [body, setBody] = useState<ReportBody | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [reasonFor, setReasonFor] = useState<"reject" | "amend" | null>(null);
  const [reason, setReason] = useState("");
  const [snapshot, setSnapshot] = useState<{ id: string; version: number; url: string; blob: Blob } | null>(null);
  const [shareResult, setShareResult] = useState<{ success: boolean; error?: string } | null>(null);
  const init = useRef<string | null>(null);
  const revision = useRef(0);
  const bodyRef = useRef<ReportBody | null>(null); bodyRef.current = body;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const draftKey = JSON.stringify(["completion-report-draft", getSession()?.tenantId, getSession()?.email, tenant, jobId]);
  const discardDraft = () => {
    try { sessionStorage.removeItem(draftKey); }
    catch { toast.error("Could not clear browser draft recovery."); }
  };
  const closeReport = () => {
    if (busy) return;
    if (dirty && !window.confirm("There are unsaved changes. Close without saving them?")) return;
    discardDraft();
    setDirty(false); init.current = null; setBody(null); setConflict(false);
    onOpenChange(false);
  };

  useEffect(() => {
    // A save started by a previous mount may have acknowledged while this
    // editor was already reopened. Only adopt its explicitly rebased draft.
    if (report && dirty && init.current === report.id) {
      const draft = readDraft(draftKey);
      if (draft?.reportId === report.id && draft.revision === report.revision &&
        draft.revision > revision.current) {
        revision.current = draft.revision;
        setConflict(false);
        if (JSON.stringify(bodyRef.current) === JSON.stringify(report.body)) {
          setDirty(false);
          discardDraft();
        }
      }
    }
    if (report && (init.current !== report.id || revision.current !== report.revision && !dirty)) {
      if (init.current !== report.id) {
        const draft = readDraft(draftKey);
        if (draft?.reportId === report.id) {
          init.current = report.id; revision.current = draft.revision;
          setBody(draft.body); setDirty(true); setConflict(draft.revision !== report.revision);
          return;
        }
      }
      init.current = report.id; revision.current = report.revision; setBody(report.body); setDirty(false);
    }
  }, [report, dirty, draftKey]);
  useEffect(() => {
    if (dirty && body && report) {
      if (revision.current === report.revision && JSON.stringify(body) === JSON.stringify(report.body)) {
        discardDraft();
        return;
      }
      try {
        sessionStorage.setItem(draftKey, JSON.stringify({ reportId: report.id, revision: revision.current, body }));
      } catch { toast.error("Browser draft recovery is unavailable. Save before leaving this report."); }
    }
  }, [body, dirty, report, draftKey]);
  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl); }, [pdfUrl]);
  useEffect(() => () => { if (snapshot) URL.revokeObjectURL(snapshot.url); }, [snapshot]);
  useEffect(() => { if (!open) { setConfirmed(false); setPdfUrl(null); setPdfBlob(null); setShareResult(null); setSnapshot(null); } }, [open]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const canEdit = !!env?.can_edit;
  const ro = !canEdit;
  const patch = useCallback((fn: (b: ReportBody) => ReportBody) => {
    setBody(b => b ? fn(b) : b); setDirty(true); setConfirmed(false);
    setPdfBlob(null); setPdfUrl(null);
  }, []);

  const apply = (next: Envelope, savedBody?: ReportBody) => {
    // An unmounted editor's response must not delete edits made after remount.
    const cachedDraft = readDraft(draftKey);
    // A reopened editor consumes this acknowledgement through the query
    // update below. Do not remove its revision handoff from an old mount.
    if (mounted.current && (!savedBody || !cachedDraft ||
      JSON.stringify(cachedDraft.body) === JSON.stringify(savedBody))) discardDraft();
    qc.setQueryData(reportKey(tenant, jobId), next);
    if (next.report) { revision.current = next.report.revision; init.current = next.report.id; setBody(next.report.body); }
    setDirty(false);
  };
  const fail = (e: unknown) => {
    if (e instanceof ReportApiError && e.status === 409) setConflict(true);
    toast.error((e as Error).message);
  };

  const save = async (quiet = false) => {
    const b = bodyRef.current; if (!report || !b) return false;
    const baseRevision = revision.current;
    const le = localErrors(b); if (le.length) { toast.error(le[0]); return false; }
    setBusy("save");
    try {
      const next = await reportRequest(report.id, tenant, "PUT", { revision: baseRevision, body: b });
      // Rebase only onto our own acknowledged write, never onto an arbitrary
      // server refresh. This also runs after unmount, preserving newer edits.
      const draft = readDraft(draftKey);
      if (draft?.reportId === report.id && draft.revision === baseRevision && next.report) {
        try {
          sessionStorage.setItem(draftKey, JSON.stringify({ ...draft, revision: next.report.revision }));
        } catch { toast.error("Browser draft recovery is unavailable. Save before leaving this report."); }
      }
      if (bodyRef.current !== b) {
        qc.setQueryData(reportKey(tenant, jobId), next);
        revision.current = next.report!.revision;
        setDirty(true);
        if (!quiet) toast.info("Saved. Your latest edits are still being saved.");
        return false;
      }
      apply(next, b); if (!quiet) toast.success("Draft saved"); return true;
    }
    catch (e) { fail(e); return false; } finally { setBusy(null); }
  };

  // autosave (ref-based timer, compares to dirty flag only)
  const saveRef = useRef(save); saveRef.current = save;
  useEffect(() => {
    if (!dirty || !canEdit || conflict || busy || !open) return;
    const t = setTimeout(() => { if (!localErrors(bodyRef.current!).length) void saveRef.current(true); }, 4000);
    return () => clearTimeout(t);
  }, [dirty, body, canEdit, conflict, busy, open]);

  const create = async () => {
    setBusy("create");
    try { const next = await reportRequest(`job/${jobId}`, tenant, "POST", {}); apply(next); }
    catch (e) { fail(e); } finally { setBusy(null); }
  };
  const autoCreated = useRef<string | null>(null);
  useEffect(() => {
    if (!open || !isExpress || !env?.can_create || report || busy || autoCreated.current === jobId) return;
    autoCreated.current = jobId;
    void create();
  }, [open, isExpress, env?.can_create, report, busy, jobId]);

  const preview = async () => {
    if (!report) return;
    if (dirty && !(await save(true))) return;
    setBusy("preview");
    try {
      const blob = await reportBlob(`${report.id}/preview`, tenant, "POST", { revision: revision.current });
      setPdfBlob(blob); setPdfUrl(URL.createObjectURL(blob)); setConfirmed(false);
      setTimeout(() => document.getElementById("report-pdf-preview")?.scrollIntoView({ behavior: "smooth" }), 50);
    } catch (e) { fail(e); } finally { setBusy(null); }
  };

  const fileName = `${env?.context.job_ref || "job"}-completion-report-v${report?.version ?? 1}.pdf`;
  const ensurePdf = async () => {
    if (pdfBlob && !dirty) return pdfBlob;
    if (!report) return null;
    try { const b = await reportBlob(`${report.id}/preview`, tenant, "POST", { revision: revision.current }); setPdfBlob(b); return b; }
    catch (e) { fail(e); return null; }
  };
  const download = async () => {
    setBusy("download"); const b = await ensurePdf(); setBusy(null); if (!b) return;
    const u = URL.createObjectURL(b), a = document.createElement("a"); a.href = u; a.download = fileName; a.click(); setTimeout(() => URL.revokeObjectURL(u), 2000);
  };
  const nativeShare = async () => {
    setBusy("native"); const b = await ensurePdf(); setBusy(null); if (!b) return;
    const file = new File([b], fileName, { type: "application/pdf" });
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: "Job Completion Report" }); } catch (e) { if ((e as Error).name !== "AbortError") toast.error((e as Error).message); } }
    else { toast.error("File sharing isn't supported on this device. The PDF was downloaded instead."); void download(); }
  };

  // Historical snapshot: read-only, never feeds the submit confirmation.
  const openSnapshot = async (historyId: string, version: number) => {
    if (!report) return;
    setBusy(`hist-${historyId}`);
    try {
      const blob = await reportBlob(`${report.id}/preview`, tenant, "POST", { revision: revision.current, history_id: historyId });
      setSnapshot({ id: historyId, version, url: URL.createObjectURL(blob), blob });
      setTimeout(() => document.getElementById("report-snapshot-preview")?.scrollIntoView({ behavior: "smooth" }), 50);
    } catch (e) { fail(e); } finally { setBusy(null); }
  };
  const downloadSnapshot = () => {
    if (!snapshot) return;
    const a = document.createElement("a"); a.href = snapshot.url; a.download = `${env?.context.job_ref || "job"}-completion-report-v${snapshot.version}-approved.pdf`; a.click();
  };

  const act = async (action: "submit" | "approve" | "reject" | "amend", why = "") => {
    if (!report) return;
    if (dirty && !(await save(true))) return;
    setBusy(action);
    try {
      apply(await reportRequest(`${report.id}/action`, tenant, "POST", { revision: revision.current, action, reason: why }));
      toast.success({ submit: "Report submitted for review.", approve: "Report approved and finalised.", reject: "Sent back to the technician for corrections.", amend: "Amendment opened. History preserved." }[action]);
      setReasonFor(null); setReason(""); setConfirmed(false); setPdfUrl(null); setPdfBlob(null);
      qc.invalidateQueries({ queryKey: ["technician-job"] }); qc.invalidateQueries({ queryKey: ["technician-jobs"] });
      qc.invalidateQueries({ queryKey: ["job", jobId] });
      qc.invalidateQueries({ queryKey: ["jobs"] }); qc.invalidateQueries({ queryKey: ["jobs-kanban"] });
      if (action === "submit") onSubmitted?.();
    } catch (e) { fail(e); } finally { setBusy(null); }
  };

  const share = async () => {
    if (!report) return;
    setBusy("share"); setShareResult(null);
    try { const r = await reportRequest<{ results: { email: { success: boolean; error?: string } } }>(`${report.id}/share`, tenant, "POST", { revision: revision.current, channels: ["email"] }); setShareResult(r.results.email); r.results.email.success ? toast.success("Report emailed to the customer.") : toast.error(r.results.email.error || "Email was not sent."); }
    catch (e) { fail(e); } finally { setBusy(null); }
  };

  const ctx = env?.context;
  const errs = body ? [...localErrors(body), ...submissionErrors(body)] : [];
  const status = report?.status;
  const missingInspectionItems = isExpress && env && body
    ? [...env.defaults.tasks, ...env.defaults.parts].filter(row => row.source_id &&
      ![...body.tasks, ...body.parts].some(existing => existing.source_id === row.source_id))
    : [];

  const Container = embedded ? "section" : DialogContent;
  const Title = embedded ? "h2" : DialogTitle;
  const Description = embedded ? "div" : DialogDescription;
  const content = (
      <Container className={cn("w-full p-0 gap-0 flex flex-col overflow-hidden bg-[#f4f6fb]", embedded ? "rounded-2xl border" : "max-w-6xl h-[100dvh] sm:h-[95dvh] rounded-none sm:rounded-2xl border-0 sm:border [&>button]:hidden")}>
        <header className="shrink-0 border-b border-slate-200 bg-white/95 backdrop-blur px-3 sm:px-6 py-3 flex flex-wrap items-center gap-3">
          {!embedded && <button type="button" onClick={closeReport} disabled={!!busy} aria-label="Close report" data-testid="button-close-report" className="grid place-items-center w-10 h-10 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800"><ArrowLeft className="w-5 h-5" /></button>}
          <div className="flex-1 min-w-0">
            <Title className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">Job Completion Report</Title>
            <Description className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
              {status && <span className={cn("rounded-full border px-2 py-0.5 font-semibold", STATUS_TONE[status])} data-testid="status-report">{STATUS_LABEL[status]}</span>}
              {report && <span>Version {report.version}</span>}
              {canEdit && <span>{busy === "save" ? "Saving…" : dirty ? "Unsaved changes" : "All changes saved"}</span>}
              {!report && <span>Structured record of the work performed</span>}
            </Description>
          </div>
          {report && canEdit && <>
            <Button variant="outline" className="rounded-xl" disabled={!!busy || !dirty} onClick={() => save()} data-testid="button-save-draft">{busy === "save" ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : null}Save Draft</Button>
          </>}
          {report && !canEdit && <Button variant="outline" className="rounded-xl" disabled={!!busy} onClick={download} data-testid="button-download-pdf">{busy === "download" ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Download className="w-4 h-4 mr-1" />}Download PDF</Button>}
        </header>

        <div className="flex-1 overflow-y-auto">
          <div className="max-w-5xl mx-auto p-3 sm:p-6 space-y-4 pb-24">
            {q.isLoading && <div className="space-y-4">{[0, 1, 2, 3].map(i => <div key={i} className="h-32 rounded-2xl bg-white animate-pulse" />)}</div>}
            {q.error && <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-5 flex items-center justify-between gap-3"><p className="text-sm text-red-700">{(q.error as Error).message}</p><Button variant="outline" onClick={() => q.refetch()}>Retry</Button></div>}
            {conflict && <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-amber-900 flex gap-2"><AlertCircle className="w-4 h-4 mt-0.5" />Someone else changed this report. Reload to get the latest version — your unsaved changes here will be replaced.</p>
              <Button size="sm" variant="outline" onClick={async () => {
                if (!window.confirm("Replace your unsaved changes with the latest saved report?")) return;
                // Keep the recoverable draft if the refresh itself fails.
                const latest = await q.refetch();
                if (latest.isSuccess) { apply(latest.data); setConflict(false); }
              }} data-testid="button-reload-conflict"><RefreshCw className="w-4 h-4 mr-1" />Reload latest</Button>
            </div>}

            {ctx && <section className="rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 grid gap-4 sm:grid-cols-[1.4fr_1fr_1fr] items-center" data-testid="card-vehicle">
              <div className="flex items-center gap-4 min-w-0">
                <div className="grid place-items-center w-16 h-16 rounded-xl bg-slate-50 border border-slate-200 shrink-0"><CarBrandLogo key={ctx.vehicle} make={ctx.vehicle_make || ctx.vehicle?.match(/^(?:Land Rover|Range Rover|Alfa Romeo|Aston Martin|Rolls Royce|Mercedes Benz|General Motors)/i)?.[0] || ctx.vehicle?.split(" ")[0] || null} size={48} /></div>
                <div className="min-w-0"><p className="text-lg font-bold text-slate-900 truncate">{ctx.vehicle || "Vehicle"}</p>
                  <p className="text-xs text-slate-500 truncate">VIN: {ctx.vin || "—"}{ctx.plate && ` · ${ctx.plate}`}</p>
                  {ctx.customer_name && <p className="text-xs text-slate-500 truncate">{ctx.customer_name}</p>}</div>
              </div>
              <div className="flex items-center gap-3 sm:border-l sm:pl-5 border-slate-200"><ClipboardCheck className="w-6 h-6 text-slate-500" /><div><p className="text-xs text-slate-500">Job #</p><p className="text-lg font-bold text-slate-900">{ctx.job_ref}</p></div></div>
              <div className="flex items-center gap-3 sm:border-l sm:pl-5 border-slate-200"><UserRound className="w-6 h-6 text-slate-500" /><div><p className="text-xs text-slate-500">Technician</p><p className="text-lg font-bold text-slate-900">{ctx.technician_name || "Unassigned"}</p></div></div>
            </section>}

            {env && !report && <section className="rounded-2xl border-2 border-dashed border-slate-300 bg-white p-8 text-center space-y-3">
              <FileText className="w-10 h-10 mx-auto text-primary" />
              <h3 className="text-lg font-bold text-slate-900">No completion report yet</h3>
              <p className="text-sm text-slate-500 max-w-md mx-auto">{isExpress ? "Recorded services and parts are pre-filled as completed. Review any exceptions and add a final comment." : "Tasks from the approved quotation, job parts and the inspection checklist will be pre-filled for you to confirm."}</p>
              {env.can_create ? <Button onClick={create} disabled={!!busy} data-testid="button-start-report">{busy === "create" ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : null}Start completion report</Button>
                : <p className="text-sm text-slate-500">You don't have permission to start a report for this job.</p>}
            </section>}

            {report && body && <>
              {status === "approved" && <div className="rounded-xl border border-green-200 bg-green-50 p-4 text-green-800 flex items-center gap-2" data-testid="report-already-approved"><ShieldCheck className="w-5 h-5" /><span>This report is already approved. Version {report.version} is read-only.</span></div>}
              {status === "rejected" && (env?.history ?? []).find(h => h.reason) && <div className="rounded-xl border border-red-200 bg-red-50 p-4"><p className="text-sm font-semibold text-red-800">Corrections requested</p><p className="text-sm text-red-700 whitespace-pre-wrap">{[...(env!.history!)].reverse().find(h => h.reason)!.reason}</p></div>}
              {missingInspectionItems.length > 0 && <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
                <p className="font-semibold">New Inspection items are not yet in this report</p>
                <ul className="mt-2 list-disc pl-5">{missingInspectionItems.map(row => <li key={row.id}>{"description" in row ? row.description : row.name}</li>)}</ul>
                <p className="mt-2">{status === "approved" ? "Create an amendment to include these items. The approved version stays unchanged." : status === "submitted" ? "Request corrections to include these items. The submitted version stays unchanged." : "Save or resolve your unsaved changes, then reload the report to see the added items."}</p>
              </div>}
              <TasksSection body={body} patch={patch} ro={ro} />
              <PartsSection body={body} patch={patch} ro={ro} catalog={(env?.catalog ?? []).filter(c => c.type === "part")} />
              {!isExpress && <>
                <InspectionSection body={body} patch={patch} ro={ro} />
                <FindingsSection body={body} patch={patch} ro={ro} />
                <PhotosSection body={body} patch={patch} ro={ro} reportId={report.id} tenant={tenant} />
              </>}
              {isExpress && !ro && <p className="text-sm text-muted-foreground">Add a final comment below before completing the job. Only change the pre-filled tasks or parts when there is an exception.</p>}
              <CommentsSection body={body} patch={patch} ro={ro} reportId={report.id} tenant={tenant} />
              {canEdit && <div className="flex justify-end">
                <Button size="lg" className="rounded-xl w-full sm:w-auto" disabled={!!busy} onClick={preview} data-testid="button-generate-report">{busy === "preview" ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <FileText className="w-4 h-4 mr-1" />}Generate Report</Button>
              </div>}

              {pdfUrl && <section id="report-pdf-preview" className="rounded-2xl border border-slate-200 bg-white p-3 sm:p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold text-slate-900">PDF preview</h3>
                  <div className="flex gap-2"><Button size="sm" variant="outline" onClick={download}><Download className="w-4 h-4 mr-1" />Download</Button><Button size="sm" variant="ghost" onClick={() => setPdfUrl(null)}>Close preview</Button></div></div>
                <iframe title="Job Completion Report PDF preview" src={pdfUrl} className="w-full h-[70dvh] rounded-lg border bg-slate-100" data-testid="iframe-pdf-preview" />
              </section>}

              {canEdit && env?.can_submit && <section className="rounded-2xl border border-primary/30 bg-white p-4 sm:p-5 space-y-3" data-testid="panel-submit">
                <h3 className="font-bold text-slate-900">{isExpress ? "Complete Job" : "Submit for review"}</h3>
                {errs.length > 0 && <ul className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3 list-disc pl-6">{errs.map(e => <li key={e}>{e}</li>)}</ul>}
                <label className="flex items-start gap-2 text-sm text-slate-700">
                  <input type="checkbox" className="mt-1 accent-[hsl(var(--primary))]" disabled={!pdfUrl || dirty} checked={confirmed} onChange={e => setConfirmed(e.target.checked)} data-testid="checkbox-confirm-preview" />
                  <span>I have previewed the generated PDF and confirm it accurately reflects the work I performed.{!pdfUrl && <span className="block text-xs text-slate-500">Generate the report first to enable this.</span>}</span>
                </label>
                {["completed", "invoiced", "paid", "delivered", "work_done"].includes(ctx?.job_status ?? "") && <p className="text-xs text-slate-500">This job has already moved past Work Started; submitting will not move it backwards.</p>}
                <Button disabled={!!busy || !confirmed || errs.length > 0 || dirty || isExpress && !body.comments.trim()} onClick={() => act("submit")} data-testid="button-submit-report">{busy === "submit" ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Send className="w-4 h-4 mr-1" />}{isExpress ? "Complete Job" : "Submit report"}</Button>
              </section>}

              {report && status !== "approved" && ["owner", "admin", "service_advisor"].includes(getSession()?.role ?? "") && <p role="status" className="text-sm rounded-lg border border-amber-200 bg-amber-50 text-amber-800 p-3" data-testid="status-share-blocked">Report must be approved before sharing.</p>}
              {(env?.can_review || env?.can_amend || env?.can_share) && <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3" data-testid="panel-review">
                <h3 className="font-bold text-slate-900">Manager review</h3>
                <div className="flex flex-wrap gap-2">
                  {env?.can_review && <>
                    <Button disabled={!!busy} onClick={() => act("approve")} data-testid="button-approve">{busy === "approve" ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <ShieldCheck className="w-4 h-4 mr-1" />}Approve and finalise</Button>
                    <Button variant="outline" disabled={!!busy} onClick={() => setReasonFor("reject")} data-testid="button-reject"><Undo2 className="w-4 h-4 mr-1" />Request corrections</Button>
                  </>}
                  {env?.can_amend && <Button variant="outline" disabled={!!busy} onClick={() => setReasonFor("amend")} data-testid="button-amend"><PencilLine className="w-4 h-4 mr-1" />Amend approved report</Button>}
                  {env?.can_share && <>
                    <Button variant="outline" disabled={!!busy} onClick={share} data-testid="button-share-email">{busy === "share" ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Mail className="w-4 h-4 mr-1" />}Email to customer</Button>
                    <Button variant="outline" disabled={!!busy} onClick={nativeShare} data-testid="button-share-native"><Share2 className="w-4 h-4 mr-1" />Share PDF</Button>
                  </>}
                </div>
                {shareResult && <p role="status" className={cn("text-sm rounded-lg border p-3", shareResult.success ? TONE.good : TONE.bad)} data-testid="status-share">{shareResult.success ? "Email sent to the customer." : `Email not sent: ${shareResult.error || "unknown error"}`}</p>}
                {reasonFor && <div className="space-y-2 rounded-lg bg-slate-50 border p-3">
                  <p className="text-sm font-semibold">{reasonFor === "reject" ? "What needs correcting?" : "Reason for amendment"}</p>
                  <Textarea rows={3} maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} className="bg-white" data-testid="input-action-reason" />
                  <div className="flex gap-2"><Button size="sm" disabled={!reason.trim() || !!busy} onClick={() => act(reasonFor, reason.trim())} data-testid="button-confirm-reason">{busy === reasonFor ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : null}Confirm</Button>
                    <Button size="sm" variant="ghost" onClick={() => { setReasonFor(null); setReason(""); }}>Cancel</Button></div>
                </div>}
              </section>}

              {(env?.history ?? []).length > 0 && <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3" data-testid="panel-history">
                <h3 className="font-bold text-slate-900 flex items-center gap-2"><History className="w-4 h-4 text-primary" />Report history</h3>
                <ol className="relative border-l border-slate-200 ml-2 space-y-3">
                  {env!.history!.map(h => <li key={h.id} className="pl-4 relative"><span className="absolute -left-[5px] top-1.5 w-2.5 h-2.5 rounded-full bg-primary" />
                    <p className="text-sm"><span className="font-semibold capitalize">{h.action.replaceAll("_", " ")}</span> · {h.actor_name} · v{h.version}</p>
                    {h.reason && <p className="text-sm text-slate-600 whitespace-pre-wrap">{h.reason}</p>}
                    <p className="text-xs text-slate-400">{new Date(h.created_at).toLocaleString()}</p>
                    {h.action === "approve" || h.action === "approved" ? <Button size="sm" variant="link" className="h-auto p-0 text-xs" disabled={!!busy} onClick={() => openSnapshot(h.id, h.version)} data-testid={`button-history-pdf-${h.id}`}>
                      {busy === `hist-${h.id}` ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : <FileText className="w-3 h-3 mr-1" />}View approved v{h.version} PDF</Button> : null}</li>)}
                </ol>
                {snapshot && <div id="report-snapshot-preview" className="space-y-2 pt-2 border-t">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-800">Approved snapshot · version {snapshot.version} <span className="font-normal text-slate-500">(read-only historical record)</span></p>
                    <div className="flex gap-2"><Button size="sm" variant="outline" onClick={downloadSnapshot} data-testid="button-download-snapshot"><Download className="w-4 h-4 mr-1" />Download</Button><Button size="sm" variant="ghost" onClick={() => setSnapshot(null)}>Close</Button></div>
                  </div>
                  <iframe title={`Approved report version ${snapshot.version}`} src={snapshot.url} className="w-full h-[70dvh] rounded-lg border bg-slate-100" data-testid="iframe-snapshot-preview" />
                </div>}
              </section>}
            </>}
          </div>
        </div>
      </Container>
  );
  return embedded ? content : <Dialog open={open} onOpenChange={o => { if (!o) closeReport(); }}>{content}</Dialog>;
}

export function CompletionReportPanel({ jobId, tenant }: { jobId: string; tenant: string }) {
  const qc = useQueryClient();
  return <CompletionReportDialog key={jobId} jobId={jobId} tenant={tenant} open embedded onOpenChange={() => {}} onSubmitted={() => { void qc.invalidateQueries(); }} />;
}

export function ReportEntry({ jobId, tenant, className, onSubmitted }: { jobId: string; tenant: string; className?: string; onSubmitted?: () => void }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="outline" size="sm" className={cn("gap-1.5", className)} onClick={() => setOpen(true)} data-testid="button-open-completion-report"><FileText className="w-4 h-4" />Job Completion Report</Button>
    {open && <CompletionReportDialog jobId={jobId} tenant={tenant} open={open} onOpenChange={setOpen} onSubmitted={onSubmitted} />}
  </>;
}

export default CompletionReportDialog;
