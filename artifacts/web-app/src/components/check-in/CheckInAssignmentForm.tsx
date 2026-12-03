import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getTenantSlug } from "@/lib/tenant";
import { toast } from "sonner";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
async function request(path: string, init?: RequestInit) {
  const response = await fetch(`${API}/api/${path}?tenant=${encodeURIComponent(getTenantSlug())}`, init);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Could not save the assignment. Please try again.");
  return data;
}

export function CheckInAssignmentForm({ jobId, onDone, onBusy }: {
  jobId: string; onDone: (saved?: boolean) => void; onBusy: (busy: boolean) => void;
}) {
  const qc = useQueryClient();
  const [bay, setBay] = useState<string | null>(null);
  const [technician, setTechnician] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const query = useQuery({
    queryKey: ["check-in-assignment", getTenantSlug(), jobId],
    queryFn: async () => {
      const [detail, team] = await Promise.all([
        request(`jobs/${jobId}`), request("jobs/meta/technicians"),
      ]);
      if (!detail.job || !Array.isArray(team.data)) throw new Error("Assignment details could not be loaded.");
      return { job: detail.job, technicians: team.data as { id: string; name: string }[] };
    },
    staleTime: 0,
  });
  const selectedBay = bay ?? query.data?.job.bay ?? "";
  const selectedTechnician = technician ?? query.data?.job.technician_id ?? "";
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (!selectedBay.trim() || !selectedTechnician) {
      setError("Enter the bay number and choose a technician.");
      return;
    }
    setPending(true); onBusy(true); setError("");
    try {
      // Same atomic job-details update used by the existing assignment editor.
      await request(`jobs/${jobId}`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bay: selectedBay.trim(), technician_id: selectedTechnician }),
      });
      // Job Cards go straight to the technician once bay and technician are set (no separate "Send to Technician" press).
      const job = query.data?.job;
      let sent = false, sendError = "";
      if (job?.type === "service_job" && job.status === "waiting") {
        try {
          await request(`jobs/${jobId}/status`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: "on_hold", expected_status: "waiting" }),
          });
          sent = true;
        } catch (err) { sendError = err instanceof Error ? err.message : ""; }
      }
      await Promise.all([
        ["job", jobId], ["jobs"], ["jobs-kanban"], ["inspections-kanban"], ["dashboard"], ["check-in-assignment", getTenantSlug(), jobId],
      ].map(queryKey => qc.invalidateQueries({ queryKey })));
      if (sent) toast.success("Assigned and sent to the technician — job moved to Inspection.");
      else if (sendError) toast.warning(`Bay and technician assigned, but the job could not be sent to the technician: ${sendError} Use Send to Technician to retry.`);
      else toast.success("Bay and technician assigned.");
      onDone(true);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Assignment could not be saved.";
      setError(message);
      toast.error(message);
    } finally { setPending(false); onBusy(false); }
  }
  return <form onSubmit={submit} className="checkin-form">
    <DialogHeader className="checkin-dialog-header">
      <DialogTitle className="text-xl">Assign bay and technician</DialogTitle>
      <DialogDescription>Check-in and customer signature are saved. Choose where the vehicle will be worked on and who will handle it.</DialogDescription>
    </DialogHeader>
    <div className="checkin-dialog-body space-y-4">
      {query.isLoading ? <p role="status">Loading assignment details…</p> : query.isError ?
        <div role="alert"><p>{query.error.message}</p><button type="button" className="checkin-outline mt-2" onClick={() => query.refetch()}>Retry</button></div> :
        <fieldset disabled={pending} className="m-0 min-w-0 space-y-4 border-0 p-0">
          <label className="block"><span className="checkin-label">Bay number</span>
            <input autoFocus required maxLength={80} aria-label="Bay number" className="checkin-input" placeholder="e.g. Bay 1" value={selectedBay} onChange={e => setBay(e.target.value)} />
          </label>
          <label className="block"><span className="checkin-label">Assigned technician</span>
            <select required aria-label="Assigned technician" className="checkin-select" value={selectedTechnician} onChange={e => setTechnician(e.target.value)}>
              <option value="">Choose a technician</option>
              {query.data?.technicians.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
          </label>
          {!query.data?.technicians.length && <p className="text-sm text-amber-700">No technicians are available. Add a team member before assigning this job.</p>}
        </fieldset>}
      {error && <p role="alert" className="text-sm text-red-600">{error} Your signed check-in is already saved.</p>}
    </div>
    <div className="checkin-dialog-footer flex flex-wrap justify-end gap-2">
      <button type="button" className="checkin-outline" disabled={pending} onClick={() => onDone(false)}>Assign later</button>
      <button type="submit" className="checkin-primary" disabled={pending || !query.data?.technicians.length || query.isError}>
        {pending ? "Saving…" : query.data?.job.type === "service_job" && query.data.job.status === "waiting" ? "Assign & Send to Technician" : "Save assignment"}
      </button>
    </div>
  </form>;
}
