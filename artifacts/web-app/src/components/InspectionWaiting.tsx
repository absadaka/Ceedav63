import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { getSession } from "@/hooks/useAuth";
import { getTenantSlug } from "@/lib/tenant";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "./ui/dialog";
import { Label } from "./ui/label";
import { Textarea } from "./ui/textarea";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");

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
  return <div className="space-y-3" data-testid="inspection-waiting">
    <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      {accepted ? "Waiting for technician to complete inspection" : "Waiting for technician to accept the job"}
      <span aria-hidden="true" className="inline-flex shrink-0 gap-1">
        {[0, 1, 2].map(i => <span key={i} className="h-1.5 w-1.5 rounded-full bg-primary motion-safe:animate-bounce" style={{ animationDelay: `${i * 160}ms` }} />)}
      </span>
    </p>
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
