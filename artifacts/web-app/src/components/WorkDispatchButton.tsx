import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Send, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "./ui/button";
import { getTenantSlug } from "@/lib/tenant";
import { getSession } from "@/hooks/useAuth";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "./ui/dialog";
import { Label } from "./ui/label";
import { Textarea } from "./ui/textarea";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");

export function WorkDispatchButton({ jobId, detail }: { jobId: string; detail?: any }) {
  const tenant = getTenantSlug(), qc = useQueryClient();
  const [, navigate] = useLocation();
  const [forceOpen, setForceOpen] = useState(false);
  const [reason, setReason] = useState("");
  const canForce = ["admin", "owner"].includes(getSession()?.role ?? "");
  const query = useQuery({
    queryKey: ["job", jobId, tenant],
    enabled: !detail,
    queryFn: async () => {
      const response = await fetch(`${API}/api/jobs/${jobId}?tenant=${encodeURIComponent(tenant)}`);
      if (!response.ok) throw new Error("Could not load the Job Card.");
      return response.json();
    },
    refetchInterval: 15000,
  });
  const current = detail ?? query.data;
  const send = useMutation({
    mutationFn: async () => {
      const response = await fetch(`${API}/api/jobs/${jobId}/dispatch-work?tenant=${encodeURIComponent(tenant)}`, { method: "POST" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not send work to the technician.");
      return result;
    },
    onSuccess: () => {
      for (const key of [["job", jobId], ["jobs"], ["jobs-kanban"], ["technician-job"], ["technician-jobs"]])
        qc.invalidateQueries({ queryKey: key });
      toast.success("Sent to technician. The work timer will start when they start work.");
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const forceStart = useMutation({
    mutationFn: async () => {
      const response = await fetch(`${API}/api/jobs/${jobId}/status?tenant=${encodeURIComponent(tenant)}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "in_progress", force_start: true, confirmed: true, expected_status: "qc", note: reason.trim() }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not force start work.");
      return result;
    },
    onSuccess: () => {
      setForceOpen(false); setReason("");
      for (const key of [["job", jobId], ["jobs"], ["jobs-kanban"], ["technician-job"], ["technician-jobs"], ["dashboard"]])
        qc.invalidateQueries({ queryKey: key });
      toast.success("Work started. The timer is running and your reason was recorded.");
    },
    onError: (error: Error) => toast.error(error.message),
  });
  if (query.isError && !detail) return <Button size="sm" variant="outline" onClick={() => query.refetch()}>Retry Job Card</Button>;
  if (current && current.job.status !== "qc") return <Button size="sm" variant="outline"
    onClick={() => navigate(`/jobs/${jobId}?tenant=${encodeURIComponent(tenant)}`)}>View Job Card</Button>;
  const sent = !!current?.workDispatch;
  const assigned = !!current?.job.technician_id && !!current?.job.bay?.trim();
  const approvalChanged = current && current.quotation?.status !== "approved";
  return <div className="min-w-0 space-y-1">
    <Button size="sm" className="h-auto w-full whitespace-normal py-2 text-center" disabled={!current || sent || send.isPending || !assigned || current?.quotationOutOfSync || approvalChanged}
      onClick={() => send.mutate()}>
      {sent ? <CheckCircle2 className="h-4 w-4" /> : <Send className="h-4 w-4" />}
      {sent ? "Sent to Technician — Awaiting Start" : send.isPending ? "Sending…" : "Assign to Start"}
    </Button>
    {current && !assigned && <p className="text-xs text-muted-foreground">Assign a technician and bay on the Job Card first.</p>}
    {approvalChanged && <p className="text-xs text-muted-foreground">The estimation needs current customer approval before it can be sent.</p>}
    {sent && <p className="text-xs text-primary">Waiting for the technician to start. The timer has not started.</p>}
    {sent && canForce && <>
      <Button size="sm" variant="outline" className="w-full" disabled={forceStart.isPending || approvalChanged || current?.quotationOutOfSync}
        onClick={() => { setReason(""); setForceOpen(true); }}>Force Start Work</Button>
      <Dialog open={forceOpen} onOpenChange={open => { if (!forceStart.isPending) { setForceOpen(open); if (!open) setReason(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Force Start Work</DialogTitle>
            <DialogDescription>This starts work and the timer on behalf of the assigned technician. Your name and reason will be recorded in the Job Card history.</DialogDescription>
          </DialogHeader>
          <Label htmlFor={`force-start-reason-${jobId}`}>Reason *</Label>
          <Textarea id={`force-start-reason-${jobId}`} required maxLength={2000} value={reason}
            disabled={forceStart.isPending} onChange={event => setReason(event.target.value)}
            placeholder="Explain why you are starting work on behalf of the technician…" />
          <DialogFooter>
            <Button variant="outline" disabled={forceStart.isPending} onClick={() => { setForceOpen(false); setReason(""); }}>Cancel</Button>
            <Button disabled={!reason.trim() || forceStart.isPending} onClick={() => forceStart.mutate()}>
              {forceStart.isPending ? "Starting…" : "Force Start Work"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>}
  </div>;
}
