import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Send, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "./ui/button";
import { getTenantSlug } from "@/lib/tenant";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");

export function WorkDispatchButton({ jobId, detail }: { jobId: string; detail?: any }) {
  const tenant = getTenantSlug(), qc = useQueryClient();
  const [, navigate] = useLocation();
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
      {sent ? "Sent to Technician — Awaiting Start" : send.isPending ? "Sending…" : "Send to Technician to Start Work"}
    </Button>
    {current && !assigned && <p className="text-xs text-muted-foreground">Assign a technician and bay on the Job Card first.</p>}
    {approvalChanged && <p className="text-xs text-muted-foreground">The estimation needs current customer approval before it can be sent.</p>}
    {sent && <p className="text-xs text-primary">Waiting for the technician to start. The timer has not started.</p>}
  </div>;
}
