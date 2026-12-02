import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { CheckInDialog } from "@/components/check-in/CheckInDialog";
import type { BookingRow } from "@/components/BookingDrawer";
import { checkInBooking, needsVehicleIntake } from "@/lib/bookingCheckIn";
import { requestJobList } from "@/lib/jobListRequest";
import { toast } from "sonner";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");

/** Bookings remain bookings until the admin explicitly chooses Check-in. */
export default function JobCardBookings({ tenant, search }: { tenant: string; search: string }) {
  const qc = useQueryClient();
  const [, navigate] = useLocation();
  const [intakeId, setIntakeId] = useState<string | null>(null);
  const bookings = useQuery({
    queryKey: ["bookings", "job-card-queue", tenant],
    queryFn: async ({ signal }) => {
      const groups = await Promise.all(["pending", "confirmed"].map(async status => {
        const rows: BookingRow[] = [];
        let page = 1;
        let total = 0;
        do {
          const result = await requestJobList<{ rows: BookingRow[]; total: number }>(
            `${API}/api/bookings?tenant=${encodeURIComponent(tenant)}&status=${status}&limit=100&page=${page++}`, signal);
          if (!Array.isArray(result.rows) || !Number.isFinite(result.total)) throw new Error("Could not load Job Card bookings.");
          rows.push(...result.rows);
          total = result.total;
          if (!result.rows.length) break;
        } while (rows.length < total);
        return rows;
      }));
      return groups.flat().filter(row => row.booking_type === "service_job" && !row.deleted_at)
        .sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
    },
    staleTime: 0,
    refetchInterval: 30_000,
  });
  const change = useMutation({
    mutationFn: async ({ booking, status }: { booking: BookingRow; status: string }) => {
      const url = `${API}/api/bookings/${booking.id}/status?tenant=${encodeURIComponent(tenant)}`;
      if (status === "checked_in") return checkInBooking(url);
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not update the booking.");
      return result;
    },
    onSuccess: (result, { booking, status }) => {
      for (const key of ["bookings", "jobs", "jobs-kanban", "dashboard"]) void qc.invalidateQueries({ queryKey: [key] });
      void qc.invalidateQueries({ queryKey: ["booking", booking.id] });
      if (status === "checked_in" && result.job) {
        if (needsVehicleIntake(result.job)) setIntakeId(result.job.id);
        else navigate(`/jobs/${result.job.id}?tenant=${encodeURIComponent(tenant)}`);
      } else toast.success(status === "confirmed" ? "Booking confirmed" : "Booking cancelled");
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const query = search.trim().toLowerCase();
  const rows = (bookings.data ?? []).filter(row => !query ||
    [row.ref, row.client_name, row.plate_number, row.notes].some(value => value?.toLowerCase().includes(query)));
  return <section aria-label="Job Card bookings" className="space-y-2">
    {bookings.isLoading && <p className="text-xs text-muted-foreground">Loading bookings…</p>}
    {bookings.isError && <div role="alert" className="rounded-lg border bg-background p-3 text-sm">
      <p>Job Card bookings could not be loaded.</p>
      <Button variant="outline" size="sm" onClick={() => bookings.refetch()}>Retry</Button>
    </div>}
    {rows.map(booking => <article key={booking.id} data-booking-id={booking.id} className="rounded-lg border border-border bg-background p-3 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <button className="font-mono text-sm font-semibold hover:underline" onClick={() => navigate(`/bookings/${booking.id}?tenant=${encodeURIComponent(tenant)}`)}>{booking.ref}</button>
        <span className="text-xs rounded border px-2 py-1">{booking.status === "confirmed" ? "Confirmed" : "Pending"}</span>
      </div>
      <div className="text-sm"><p className="font-medium">{booking.client_name ?? "—"}</p><p>{booking.plate_number ?? "—"}</p>
        <p className="text-xs text-muted-foreground">{new Date(booking.scheduled_at).toLocaleString()}</p></div>
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="outline" disabled={change.isPending || booking.status === "confirmed"} onClick={() => change.mutate({ booking, status: "confirmed" })}>Confirmed</Button>
        <Button size="sm" variant="outline" disabled={change.isPending} onClick={() => {
          if (window.confirm(`Cancel booking ${booking.ref}? It will remain in booking history.`)) change.mutate({ booking, status: "cancelled" });
        }}>Cancelled</Button>
        <Button size="sm" disabled={change.isPending} onClick={() => change.mutate({ booking, status: "checked_in" })}>Check-in</Button>
      </div>
    </article>)}
    {intakeId && <CheckInDialog jobId={intakeId} open onOpenChange={open => { if (!open) setIntakeId(null); }}
      onSuccess={() => navigate(`/jobs/${intakeId}?tenant=${encodeURIComponent(tenant)}`)} />}
  </section>;
}
