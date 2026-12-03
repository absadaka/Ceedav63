import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, MessageSquareText, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");

async function call<T>(path: string, tenant: string, method: string, body?: unknown): Promise<T> {
  const r = await fetch(`${API}/api/jobs/${path}?tenant=${encodeURIComponent(tenant)}`, {
    method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(data?.error || "Request failed");
  return data as T;
}

/** Customer-facing Express work summary; printed on the invoice. */
export function ExpressWorkSummary({ jobId, tenant, saved, editable, hasItems, onDraftChange }: {
  jobId: string; tenant: string; saved: string | null; editable: boolean; hasItems: boolean;
  /** Lets Create Invoice use (and save) text typed here without a separate Save click. */
  onDraftChange?: (draft: string) => void;
}) {
  const qc = useQueryClient();
  const [text, setText] = useState(saved ?? "");
  useEffect(() => { setText(saved ?? ""); }, [saved]);
  const dirty = text.trim() !== (saved ?? "").trim();
  useEffect(() => { onDraftChange?.(text); }, [text, onDraftChange]);

  const save = useMutation({
    mutationFn: (summary: string) => call<{ summary: string }>(`${jobId}/work-summary`, tenant, "PUT", { summary }),
    onSuccess: ({ summary }) => {
      // Update the cached job now so Create Invoice works without waiting for a refetch.
      qc.setQueriesData({ queryKey: ["job", jobId] }, (previous: any) => previous ? { ...previous, workSummary: summary } : previous);
      qc.invalidateQueries({ queryKey: ["job", jobId] });
      toast.success("Work summary saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const ai = useMutation({
    mutationFn: () => call<{ summary: string }>(`${jobId}/work-summary/ai`, tenant, "POST", {}),
    onSuccess: ({ summary }) => { setText(summary); toast.success("Summary written. Review or edit it, then save."); },
    onError: (e: Error) => toast.error(e.message),
  });
  const writeWithAi = () => {
    if (text.trim() && !window.confirm("Replace the current summary with an AI-written one?")) return;
    ai.mutate();
  };

  return (
    <div id="express-work-summary" className="mt-4 rounded-lg border bg-background p-4 space-y-3" data-testid="express-work-summary">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold flex items-center gap-1.5"><MessageSquareText className="w-4 h-4" />Work Summary</h3>
          <p className="text-xs text-muted-foreground">Shown to the customer on the invoice. Required before creating the invoice.</p>
        </div>
        {editable && (
          <Button type="button" size="sm" variant="outline" disabled={!hasItems || ai.isPending || save.isPending} onClick={writeWithAi}
            title={hasItems ? undefined : "Add a service or part first"} data-testid="button-express-ai-summary">
            {ai.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Sparkles className="w-4 h-4 mr-1" />}
            {text.trim() ? "Rewrite with AI" : "Write with AI"}
          </Button>
        )}
      </div>
      {editable ? <>
        <Textarea rows={4} maxLength={2000} disabled={ai.isPending} value={text} onChange={e => setText(e.target.value)}
          placeholder="Summarise the work done and anything the customer should know…" aria-label="Work summary" data-testid="input-express-work-summary" />
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">{saved && !dirty ? "Saved" : dirty ? "Unsaved changes" : "Not saved yet"} · {text.length}/2000</p>
          <Button size="sm" disabled={!text.trim() || !dirty || save.isPending} onClick={() => save.mutate(text.trim())} data-testid="button-save-express-summary">
            {save.isPending && <Loader2 className="w-4 h-4 animate-spin mr-1" />}Save Summary
          </Button>
        </div>
      </> : <p className="text-sm whitespace-pre-wrap">{saved || "No summary recorded."}</p>}
    </div>
  );
}
