import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
async function summaryRequest(jobId: string, tenant: string, method: string, suffix: string, body: unknown) {
  const response = await fetch(`${API}/api/jobs/${jobId}/inspection-summary${suffix}?tenant=${encodeURIComponent(tenant)}`, {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || "Could not update the inspection summary.");
  return data as { summary: string };
}

export function InspectionAiWriter({ jobId, tenant, text, onChange, disabled = false }: {
  jobId: string; tenant: string; text: string; onChange: (text: string) => void; disabled?: boolean;
}) {
  const current = useRef(text);
  current.current = text;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const draft = useMutation({
    mutationFn: (findings: string) => summaryRequest(jobId, tenant, "POST", "/ai", { findings }),
    onSuccess: (data, original) => {
      if (!mounted.current) return;
      if (current.current !== original) { toast.info("Your text changed while AI was writing. Your edits were kept; try again when ready."); return; }
      onChange(data.summary);
      toast.success("Inspection summary drafted. Review and edit it before saving or submitting.");
    },
    onError: (error: Error) => toast.error(error.message),
  });
  return <Button type="button" size="sm" variant="outline" className="gap-1.5 rounded-lg border-blue-200 text-blue-700 hover:bg-blue-50"
    data-testid="button-inspection-ai" disabled={disabled || draft.isPending} onClick={() => {
      if (text.trim() && !window.confirm("Replace the current inspection text with an AI-written draft?")) return;
      draft.mutate(text);
    }}>
    {draft.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
    {draft.isPending ? "Writing…" : text.trim() ? "Rewrite with AI" : "Write with AI"}
  </Button>;
}

/** The reviewed note, not the unsaved AI output, is copied to quotation Notes. */
export function InspectionSummary({ jobId, tenant, saved, editable, quotationId }: {
  jobId: string; tenant: string; saved: string | null; editable: boolean; quotationId?: string | null;
}) {
  const qc = useQueryClient();
  const [text, setText] = useState(saved ?? "");
  const lastSaved = useRef(saved ?? "");
  useEffect(() => {
    // Polling another session's changes must not discard a draft being edited here.
    const previousSaved = lastSaved.current;
    setText(current => current === previousSaved ? saved ?? "" : current);
    lastSaved.current = saved ?? "";
  }, [saved]);
  const save = useMutation({
    mutationFn: (summary: string) => summaryRequest(jobId, tenant, "PUT", "", { summary }),
    onSuccess: ({ summary }) => {
      lastSaved.current = summary;
      setText(summary);
      qc.setQueriesData({ queryKey: ["job", jobId] }, (previous: any) => previous ? { ...previous, inspectionSummary: summary } : previous);
      qc.invalidateQueries({ queryKey: ["job", jobId] });
      qc.invalidateQueries({ queryKey: ["technician-job"] });
      if (quotationId) qc.invalidateQueries({ queryKey: ["quotation", quotationId] });
      toast.success("Inspection note saved. It will appear in quotation Notes.");
    },
    onError: (error: Error) => toast.error(error.message),
  });
  if (!editable && !saved) return null;
  return <section className="mt-4 rounded-lg border bg-background p-4 space-y-3" data-testid="inspection-summary">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold">Inspection notes</h3>
      {editable && <InspectionAiWriter jobId={jobId} tenant={tenant} text={text} onChange={setText} disabled={save.isPending} />}
    </div>
    <p className="text-xs text-muted-foreground">Describe the findings and recommended work. Save the reviewed text to the Job Card notes and quotation Notes.</p>
    {editable ? <>
      <Textarea aria-label="Inspection summary" value={text} onChange={event => setText(event.target.value)} disabled={save.isPending}
        maxLength={5000} rows={4} placeholder="Write inspection findings or use Write with AI…" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">{text.trim() !== (saved ?? "").trim() ? "Unsaved changes" : saved ? "Saved" : "AI drafts need your review before saving."}</span>
        <Button type="button" size="sm" disabled={!text.trim() || save.isPending || text.trim() === (saved ?? "").trim()}
          onClick={() => save.mutate(text.trim())}> {save.isPending ? "Saving…" : "Save inspection note"}</Button>
      </div>
    </> : <p className="whitespace-pre-wrap text-sm">{saved}</p>}
  </section>;
}
