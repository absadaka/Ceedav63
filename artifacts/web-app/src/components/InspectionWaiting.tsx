import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Circle, LoaderCircle } from "lucide-react";
import { getSession } from "@/hooks/useAuth";
import { getTenantSlug } from "@/lib/tenant";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "./ui/dialog";
import { Label } from "./ui/label";
import { Textarea } from "./ui/textarea";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");

export function InspectionProgress({ accepted, completed = false }: { accepted: boolean; completed?: boolean }) {
  return <ol aria-label="Inspection progress" className="grid gap-3 sm:grid-cols-2">
    {[
      { label: "Accept Job", done: accepted || completed, active: !accepted && !completed },
      { label: "Complete Inspection", done: completed, active: accepted && !completed },
    ].map((step, index) => <li key={step.label} data-testid={`inspection-step-${index + 1}`}
      data-state={step.done ? "complete" : step.active ? "current" : "pending"}
      aria-current={step.active ? "step" : undefined}
      className={`flex items-center gap-3 rounded-lg border px-4 py-3 ${step.done ? "border-emerald-200 bg-emerald-50" : step.active ? "border-blue-400 bg-white shadow-sm ring-1 ring-blue-200" : "border-slate-200 bg-white/60"}`}>
      <span aria-hidden="true" className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${step.done ? "bg-emerald-600 text-white" : step.active ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-400"}`}>
        {step.done ? <Check className="h-5 w-5" strokeWidth={3} /> : step.active ? <LoaderCircle className="h-5 w-5 motion-safe:animate-spin" /> : <Circle className="h-5 w-5" />}
      </span>
      <div>
        <p className={`text-sm font-semibold ${step.active ? "text-blue-950" : step.done ? "text-emerald-950" : "text-slate-500"}`}>{step.label}</p>
        <p className={`text-xs ${step.done ? "text-emerald-700" : step.active ? "text-blue-700" : "text-slate-500"}`}>{step.done ? "Completed" : step.active ? "Waiting for technician" : "Up next"}</p>
      </div>
    </li>)}
  </ol>;
}

export function InspectionWaiting({ jobId, accepted }: { jobId: string; accepted: boolean }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const qc = useQueryClient();
  const canForce = ["owner", "admin"].includes(getSession()?.role ?? "");
  const mutation = useMutation({
    mutationFn: async () => {
      const response = await fetch(`${API}/api/jobs/${jobId}/inspection/override?tenant=${encodeURIComponent(getTenantSlug())}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmed: true, reason: reason.trim() }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not force inspection.");
      return result;
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["job", jobId] });
      setOpen(false); setReason("");
      toast.success("Manual inspection enabled. Add services and parts, then move to Estimation.");
    },
    onError: (error: Error) => { toast.error(error.message); qc.invalidateQueries({ queryKey: ["job", jobId] }); },
  });
  return <div className="space-y-4 rounded-xl border border-blue-200 bg-blue-50/80 p-4 sm:p-5" data-testid="inspection-waiting">
    <p role="status" className="flex items-center gap-2 text-sm font-semibold text-blue-950">
      {accepted ? "Waiting for technician to complete inspection" : "Waiting for technician to accept the job"}
      <span aria-hidden="true" className="inline-flex shrink-0 gap-1">
        {[0, 1, 2].map(i => <span key={i} className="h-1.5 w-1.5 rounded-full bg-primary motion-safe:animate-bounce" style={{ animationDelay: `${i * 160}ms` }} />)}
      </span>
    </p>
    <InspectionProgress accepted={accepted} />
    {canForce && <Button variant="outline" size="sm" onClick={() => { setReason(""); setOpen(true); }}>Force Inspection</Button>}
    <Dialog open={open} onOpenChange={value => { if (!mutation.isPending) setOpen(value); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Force Inspection?</DialogTitle>
          <DialogDescription>Take over inspection manually if the technician cannot proceed. Any running inspection timer will stop. Add the services and parts, then move to Estimation. Your name and reason will be recorded; customer approval is still required before work.</DialogDescription>
        </DialogHeader>
        <Label htmlFor="inspection-override-reason">Reason</Label>
        <Textarea id="inspection-override-reason" value={reason} onChange={event => setReason(event.target.value)} maxLength={2000} placeholder="Why are you taking over the inspection?" />
        <DialogFooter>
          <Button variant="outline" disabled={mutation.isPending} onClick={() => setOpen(false)}>Cancel</Button>
          <Button disabled={!reason.trim() || mutation.isPending} onClick={() => mutation.mutate()}>{mutation.isPending ? "Updating…" : "Confirm Force Inspection"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
