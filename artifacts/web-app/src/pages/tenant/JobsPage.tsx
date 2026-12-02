import {
  Wrench, Search, LayoutGrid, List,
  Clock, User,
} from "lucide-react";
import CarBrandLogo from "@/components/CarBrandLogo";
import { useState, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Input }    from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge }    from "@/components/ui/badge";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { EXPRESS_CARD_CLASS, EXPRESS_ROW_CLASS } from "@/lib/expressAppearance";
import { statusClass, statusLabel } from "@/lib/status";
import StatusTransitionModal, { JOB_STATUSES, EXPRESS_JOB_STATUSES } from "@/components/StatusTransitionModal";
import JobDrawer from "@/components/JobDrawer";
import BookingDrawer from "@/components/BookingDrawer";
import { CheckInDialog } from "@/components/check-in/CheckInDialog";
import { checkInBooking, needsVehicleIntake } from "@/lib/bookingCheckIn";
import { loadPendingJobBookings } from "@/lib/pendingJobBookings";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

import { getTenantSlug } from "@/lib/tenant";
import { JobListRequestError, requestJobList, retryJobList } from "@/lib/jobListRequest";
const API     = import.meta.env.BASE_URL.replace(/\/$/, "");

const BOARD_LANES = [
  { key: "new",        label: "New",        statusKeys: ["new"],                                               color: "bg-slate-100  text-slate-700  border-slate-300"  },
  { key: "waiting",    label: "Checked-in", statusKeys: ["waiting"],                                           color: "bg-yellow-100 text-yellow-800 border-yellow-300" },
  { key: "on_hold",    label: "Inspection",  statusKeys: ["on_hold", "qc", "in_progress", "waiting_parts"],    color: "bg-indigo-100 text-indigo-800 border-indigo-300" },
  { key: "completed",  label: "Work Done",   statusKeys: ["completed", "invoiced", "paid", "delivered"],       color: "bg-green-100  text-green-800  border-green-300"  },
] as const;

function KanbanSkeleton() {
  return (
    <div className="flex gap-4 pb-4 overflow-x-auto">
      {BOARD_LANES.map(lane => (
        <div key={lane.key} className="min-w-[260px] flex-1">
          <div className="flex items-center justify-between mb-3">
            <Skeleton className="h-3.5 w-24" /><Skeleton className="h-4 w-5 rounded-full" />
          </div>
          <div className="space-y-2">
            <div className="bg-background border border-border rounded-lg p-3 space-y-2.5">
              <Skeleton className="h-3 w-full" /><Skeleton className="h-2.5 w-3/4" />
              <div className="flex items-center justify-between pt-1">
                <Skeleton className="h-5 w-14 rounded-full" /><Skeleton className="w-6 h-6 rounded-full" />
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

interface KanbanJob {
  id: string; ref: string; status: string; priority: string;
  bay: string | null; started_at: string | null; created_at: string;
  customer_concern: string | null; client_name: string | null;
  plate_number: string | null; make: string | null; model: string | null;
  technician_name: string | null;
  pendingBookingId?: string;
  scheduled_at?: string;
}

interface ListJob extends KanbanJob {
  advisor_name: string | null; technician_id: string | null;
}

const PRIORITY_COLORS: Record<string, string> = {
  urgent: "bg-red-100 text-red-700 border-red-200",
  high:   "bg-orange-100 text-orange-700 border-orange-200",
  normal: "bg-blue-50 text-blue-700 border-blue-200",
  low:    "bg-gray-100 text-gray-600 border-gray-200",
};

function elapsed(d: string) {
  const ms = Date.now() - new Date(d).getTime();
  const h  = Math.floor(ms / 3600000);
  const m  = Math.floor((ms % 3600000) / 60000);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function KanbanCard({ job, onClick, express = false, onCheckIn, checkingIn = false }: { job: KanbanJob; onClick: () => void; express?: boolean; onCheckIn?: () => void; checkingIn?: boolean }) {
  return (
    <div onClick={onClick} className={cn("border rounded-lg px-4 py-3.5 flex flex-col gap-2.5 cursor-pointer hover:shadow-sm transition-all group", express ? EXPRESS_CARD_CLASS : "bg-background border-border hover:border-primary/40")}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Wrench className="w-4 h-4 shrink-0" style={{ color: "#1418ff" }} />
          <span className="text-sm font-mono font-semibold text-muted-foreground">{job.ref}</span>
        </div>
        {job.priority !== "normal" && (
          <span className={cn("text-xs font-medium border rounded px-1.5 py-0.5 shrink-0", PRIORITY_COLORS[job.priority])}>{job.priority}</span>
        )}
      </div>
      <div className="flex items-center gap-1.5 text-[15px] text-foreground min-w-0">
        <User className="w-4 h-4 shrink-0" style={{ color: "#1418ff" }} />
        <span className="truncate font-medium">{job.client_name ?? "—"}</span>
      </div>
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1.5 text-sm text-muted-foreground min-w-0">
          <CarBrandLogo make={job.make} size={22} />
          <span className="font-mono truncate">{job.plate_number ?? "—"}</span>
        </div>
        <div className="flex items-center gap-1.5 text-sm text-muted-foreground shrink-0">
          <Clock className="w-4 h-4" />{elapsed(job.started_at ?? job.created_at)}
        </div>
      </div>
      {job.pendingBookingId && <div className="flex items-center justify-between gap-2 border-t pt-2">
        <span className="text-xs text-muted-foreground">Booking · {new Date(job.scheduled_at!).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}</span>
        <Button size="sm" disabled={checkingIn} onClick={event => { event.stopPropagation(); onCheckIn?.(); }}>
          {checkingIn ? "Checking in…" : "Check in"}
        </Button>
      </div>}
    </div>
  );
}

export default function JobsPage({ jobType = "service_job" }: { jobType?: "service_job" | "express_job" }) {
  const lanes = jobType === "express_job" ? EXPRESS_JOB_STATUSES.map(stage => ({
    key: stage.key, label: stage.label, statusKeys: stage.key === "invoiced" ? ["invoiced", "paid"] : [stage.key], color: stage.color,
  })) : BOARD_LANES;
  const basePath = jobType === "express_job" ? "/express-jobs" : "/jobs";
  const title = jobType === "express_job" ? "Express" : "Job Cards";
  const [createOpen, setCreateOpen] = useState(false);
  const [intakeJobId, setIntakeJobId] = useState<string | null>(null);
  const qc = useQueryClient();
  const tenant = getTenantSlug();
  const [, navigate]    = useLocation();
  const [view, setView] = useState<"board" | "list">("board");
  const [q, setQ]       = useState("");
  const [page, setPage] = useState(1);
  const [movingJob, setMovingJob]       = useState<KanbanJob | null>(null);
  const [expandedLane, setExpandedLane] = useState<{key:string;label:string;statusKeys:readonly string[];color:string} | null>(null);

  const pendingBookings = useQuery({
    queryKey: ["bookings", tenant, "awaiting-job-card"],
    queryFn: ({ signal }) => loadPendingJobBookings(API, tenant, signal),
    enabled: jobType === "service_job",
    retry: retryJobList,
    refetchInterval: query => query.state.error ? false : 30_000,
  });
  const pendingCards = useMemo<ListJob[]>(() => (jobType === "service_job" ? pendingBookings.data ?? [] : []).map(booking => ({
    id: `booking:${booking.id}`, pendingBookingId: booking.id, ref: booking.ref, status: "new", priority: "normal",
    scheduled_at: booking.scheduled_at, created_at: booking.created_at, started_at: null,
    client_name: booking.client_name, plate_number: booking.plate_number, make: booking.vehicle_make, model: booking.vehicle_model,
    customer_concern: booking.notes, bay: null, technician_name: null, technician_id: null, advisor_name: null,
  })), [pendingBookings.data, jobType]);
  const bookingCheckIn = useMutation({
    mutationFn: (bookingId: string) => checkInBooking(`${API}/api/bookings/${bookingId}/status?tenant=${encodeURIComponent(tenant)}`),
    onSuccess: result => {
      // Remove the booking immediately; it will be replaced by the linked job on refetch.
      qc.setQueryData(["bookings", tenant, "awaiting-job-card"], (rows: { id: string }[] | undefined) =>
        rows?.filter(row => row.id !== result.booking.id));
      for (const key of ["bookings", "jobs", "jobs-kanban", "dashboard"]) void qc.invalidateQueries({ queryKey: [key] });
      setExpandedLane(null);
      if (needsVehicleIntake(result.job)) setIntakeJobId(result.job.id);
      else navigate(`/jobs/${result.job.id}?tenant=${encodeURIComponent(tenant)}`);
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const openCard = (job: KanbanJob) => {
    setExpandedLane(null);
    navigate(`${job.pendingBookingId ? "/bookings" : basePath}/${job.pendingBookingId ?? job.id}?tenant=${encodeURIComponent(tenant)}`);
  };
  const renderCard = (job: KanbanJob) => <KanbanCard key={job.id} job={job} express={jobType === "express_job"}
    onClick={() => openCard(job)} onCheckIn={() => bookingCheckIn.mutate(job.pendingBookingId!)} checkingIn={bookingCheckIn.isPending} />;

  const board = useQuery<Record<string, KanbanJob[]>>({
    queryKey: ["jobs-kanban", tenant, jobType],
    queryFn: async ({ signal }) => {
      const data = await requestJobList<Record<string, KanbanJob[]>>(`${API}/api/jobs/kanban?tenant=${encodeURIComponent(tenant)}&type=${jobType}`, signal);
      if (!data || typeof data !== "object" || lanes.some(lane => lane.statusKeys.some(key => !Array.isArray(data[key])))) {
        throw new Error("The job cards response was incomplete. Please try again.");
      }
      return data;
    },
    retry: retryJobList,
    refetchInterval: query => query.state.error ? false : 30_000,
  });
  const { data: kanbanData, isLoading: kanbanLoading } = board;

  const list = useQuery<{ data: ListJob[]; total: number }>({
    queryKey: ["jobs", tenant, jobType, q, page],
    queryFn: async ({ signal }) => {
      const data = await requestJobList<{ data: ListJob[]; total: number }>(`${API}/api/jobs?tenant=${encodeURIComponent(tenant)}&type=${jobType}&q=${encodeURIComponent(q)}&limit=100&page=${page}`, signal);
      if (!data || !Array.isArray(data.data)) throw new Error("The job cards response was incomplete. Please try again.");
      return data;
    },
    retry: retryJobList,
    enabled: view === "list",
    refetchInterval: 30_000,
  });
  const { data: listData, isLoading: listLoading } = list;
  const activeQuery = view === "board" ? board : list;
  const error = activeQuery.error;
  const needsSignIn = error instanceof JobListRequestError && [401, 403].includes(error.status);

  const boardData = useMemo<Record<string, KanbanJob[]> | undefined>(() => {
    if (!kanbanData) return undefined;
    const lq = q.toLowerCase();
    const matchFn = (j: KanbanJob) =>
      !q || [j.ref, j.client_name, j.plate_number, j.customer_concern].some(v => v?.toLowerCase().includes(lq));
    const result: Record<string, KanbanJob[]> = {};
    for (const lane of lanes) {
      result[lane.key] = [...(lane.key === "new" ? pendingCards : []), ...lane.statusKeys.flatMap(sk => kanbanData[sk] ?? [])].filter(matchFn);
    }
    return result;
  }, [kanbanData, q, jobType, pendingCards]);
  const matchingPendingCards = pendingCards.filter(job => !q || [job.ref, job.client_name, job.plate_number, job.customer_concern]
    .some(value => value?.toLowerCase().includes(q.toLowerCase())));
  const listRows = [...(page === 1 ? matchingPendingCards : []), ...(listData?.data ?? [])];

  return (
    <div>
      <div className="-mx-6 -mt-6 px-6 pt-6 pb-4 bg-white space-y-5">
        <div className="flex items-center justify-between">
          <h1 className="page-title">{title}</h1>
          {jobType === "express_job" && <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => navigate(`/express-jobs/history?tenant=${encodeURIComponent(tenant)}`)}>Previous Express history</Button>
            <Button onClick={() => setCreateOpen(true)}>New Express</Button>
          </div>}
          {jobType === "service_job" && <Button onClick={() => setCreateOpen(true)}>New Booking</Button>}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
            <Input placeholder={jobType === "express_job" ? "Search Express…" : "Search job cards…"} value={q} onChange={e => { setQ(e.target.value); setPage(1); }} className="pl-9 h-8 text-sm" />
          </div>
          <div className="ml-auto flex items-center border border-border rounded-md overflow-hidden">
            {(["board", "list"] as const).map((v, i) => (
              <button key={v} onClick={() => setView(v)} className={cn(
                "px-2.5 py-1.5 flex items-center gap-1.5 text-xs font-medium transition-colors",
                i > 0 && "border-l border-border",
                view === v ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
              )}>
                {v === "board" ? <><LayoutGrid className="w-3.5 h-3.5" />Board</> : <><List className="w-3.5 h-3.5" />List</>}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="-mx-6 h-6 bg-gradient-to-b from-white to-[#f2f3ff]" />

      <div className="-mx-6 -mb-6 px-6 pb-6 bg-[#f2f3ff] min-h-[60vh]">

      {jobType === "service_job" && pendingBookings.error && !error && <div role="alert" className="rounded-xl border border-amber-200 bg-white p-4 mb-4">
        <p>Pending bookings couldn’t be loaded. {pendingBookings.error.message}</p>
        <Button variant="outline" disabled={pendingBookings.isFetching} onClick={() => pendingBookings.refetch()}>Retry bookings</Button>
      </div>}
      {error && (
        <div role="alert" className="rounded-xl border border-amber-200 bg-white p-6">
          <h2 className="font-semibold">{needsSignIn ? (jobType === "express_job" ? "Sign in to view Express" : "Sign in to view job cards") : (jobType === "express_job" ? "Express couldn’t be loaded" : "Job cards couldn’t be loaded")}</h2>
          <p className="mt-2 text-sm text-muted-foreground">{error.message}</p>
          {needsSignIn ? <a className="mt-4 inline-flex rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground" href={`${API}/${encodeURIComponent(tenant)}/login`}>Sign in</a> : (
            <button type="button" disabled={activeQuery.isFetching} className="mt-4 rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground" onClick={() => activeQuery.refetch()}>{activeQuery.isFetching ? "Retrying…" : "Retry"}</button>
          )}
        </div>
      )}
      {!error && view === "board" && (
        kanbanLoading || (jobType === "service_job" && pendingBookings.isLoading) ? <KanbanSkeleton /> : (
          <div className="flex gap-4 pb-6 overflow-x-auto">
            {lanes.map(lane => {
              const jobs: KanbanJob[] = boardData?.[lane.key] ?? [];
              const visible = jobs.slice(0, 5);
              const extra   = jobs.length - visible.length;
              return (
                <div key={lane.key} data-board-lane={lane.key} className="min-w-[260px] flex-1">
                  <div className="flex items-center justify-between mb-3">
                    <button
                      onClick={() => setExpandedLane(lane)}
                      className="text-xs font-semibold text-muted-foreground uppercase tracking-wide hover:text-foreground transition-colors"
                    >
                      {lane.label}
                    </button>
                    <span className={cn(
                      "text-[10px] font-semibold rounded-full px-1.5 py-0.5 border cursor-pointer",
                      jobs.length > 0 ? lane.color : "bg-muted text-muted-foreground border-border",
                    )} onClick={() => jobs.length > 0 && setExpandedLane(lane)}>{jobs.length}</span>
                  </div>
                  <div className={cn(
                    "min-h-[80px] space-y-2 rounded-lg p-1",
                    jobs.length === 0 && "border border-dashed border-border flex items-center justify-center",
                  )}>
                    {jobs.length === 0
                      ? <p className="text-xs text-muted-foreground/40 py-4">{jobType === "express_job" ? "No Express work" : "No job cards"}</p>
                      : visible.map(renderCard)}
                  </div>
                  {extra > 0 && (
                    <button
                      onClick={() => setExpandedLane(lane)}
                      className="mt-2 w-full text-center text-xs text-muted-foreground hover:text-foreground transition-colors py-1"
                    >
                      +{extra} more
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )
      )}

      {/* Lane sheet — all jobs for the selected status */}
      <Sheet open={!!expandedLane} onOpenChange={o => !o && setExpandedLane(null)}>
        <SheetContent side="right" className="w-[420px] sm:w-[480px] flex flex-col p-0">
          <SheetHeader className="px-6 py-4 border-b border-border shrink-0">
            <div className="flex items-center gap-2">
              {expandedLane && (
                <span className={cn("text-[11px] font-semibold rounded-full px-2 py-0.5 border", expandedLane.color)}>
                  {(boardData?.[expandedLane.key] ?? []).length}
                </span>
              )}
              <SheetTitle className="text-base">{expandedLane?.label}</SheetTitle>
            </div>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-2">
            {expandedLane && (boardData?.[expandedLane.key] ?? []).length === 0 && (
              <p className="text-sm text-muted-foreground text-center py-12">{jobType === "express_job" ? "No Express work in this status" : "No job cards in this status"}</p>
            )}
            {expandedLane && (boardData?.[expandedLane.key] ?? []).map(renderCard)}
          </div>
        </SheetContent>
      </Sheet>

      {!error && view === "list" && (
        <div className="rounded-lg border border-border bg-background overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/40">
                {["Job", "Customer", "Vehicle", "Status", "Technician", "Priority"].map((h, i) => (
                  <th key={h} className={cn(
                    "text-left px-4 py-2.5 text-xs font-medium text-muted-foreground",
                    i === 1 && "hidden md:table-cell", i === 2 && "hidden lg:table-cell",
                    i === 4 && "hidden sm:table-cell", i === 5 && "hidden lg:table-cell",
                  )}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {listLoading
                ? Array.from({ length: 5 }).map((_, i) => (
                    <tr key={i} className="border-b border-border last:border-0">
                      {[16, 28, 20, 20, 20, 12].map((w, j) => (
                        <td key={j} className={cn("px-4 py-3", j === 1 && "hidden md:table-cell", j === 2 && "hidden lg:table-cell", j === 4 && "hidden sm:table-cell", j === 5 && "hidden lg:table-cell")}>
                          <Skeleton className={`h-3 w-${w}`} />
                        </td>
                      ))}
                    </tr>
                  ))
                : !listRows.length
                  ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-20 text-center">
                        <div className="flex flex-col items-center gap-3">
                          <Wrench className="w-10 h-10 text-muted-foreground/20" />
                          <p className="text-[15px] font-medium text-muted-foreground">{jobType === "express_job" ? "No Express work yet" : "No job cards yet"}</p>
                          <p className="text-sm text-muted-foreground/70">{jobType === "express_job" ? "Select New Express to create your first card." : "Create a Job Card booking, then check it in to create its job card."}</p>
                        </div>
                      </td>
                    </tr>
                  )
                  : listRows.map(job => (
                      <tr key={job.id} onClick={() => openCard(job)}
                        className={cn("border-b last:border-0 cursor-pointer transition-colors", jobType === "express_job" ? EXPRESS_ROW_CLASS : "border-border hover:bg-muted/30")}>
                        <td className="px-4 py-3">
                          <div className="font-mono text-xs font-semibold">{job.ref}</div>
                          <div className="text-xs text-muted-foreground mt-0.5 line-clamp-1 max-w-[140px]">{job.customer_concern ?? "—"}</div>
                        </td>
                        <td className="px-4 py-3 hidden md:table-cell text-sm">{job.client_name ?? "—"}</td>
                        <td className="px-4 py-3 hidden lg:table-cell">
                          {job.plate_number ? <span className="font-mono text-xs">{job.plate_number}</span> : <span className="text-muted-foreground">—</span>}
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant="outline" className={cn("text-xs font-medium border", statusClass(jobType === "express_job" && job.status === "paid" ? "invoiced" : job.status))}>
                            {statusLabel(jobType === "express_job" && job.status === "paid" ? "invoiced" : job.status)}
                          </Badge>
                          {job.pendingBookingId && <Button className="ml-2" size="sm" disabled={bookingCheckIn.isPending}
                            onClick={event => { event.stopPropagation(); bookingCheckIn.mutate(job.pendingBookingId!); }}>
                            {bookingCheckIn.isPending ? "Checking in…" : "Check in"}
                          </Button>}
                        </td>
                        <td className="px-4 py-3 hidden sm:table-cell text-sm">
                          {job.technician_name ?? <span className="text-muted-foreground/40">Unassigned</span>}
                        </td>
                        <td className="px-4 py-3 hidden lg:table-cell">
                          <span className={cn("text-[11px] font-medium border rounded px-1.5 py-0.5", PRIORITY_COLORS[job.priority])}>
                            {job.priority}
                          </span>
                        </td>
                      </tr>
                    ))
              }
            </tbody>
          </table>
        </div>
      )}

      {view === "list" && !!listData && (
        <div className="flex items-center justify-between mt-4 text-sm">
          <button disabled={page === 1 || listLoading} onClick={() => setPage(p => p - 1)}>Previous</button>
          <span>Page {page} of {Math.max(1, Math.ceil(listData.total / 100))} · {listData.total} jobs{jobType === "service_job" && matchingPendingCards.length > 0 ? ` · ${matchingPendingCards.length} pending bookings on page 1` : ""}</span>
          <button disabled={page * 100 >= listData.total || listLoading} onClick={() => setPage(p => p + 1)}>Next</button>
        </div>
      )}
      {movingJob && (
        <StatusTransitionModal
          open={!!movingJob}
          onOpenChange={o => { if (!o) setMovingJob(null); }}
          jobId={movingJob.id}
          jobRef={movingJob.ref}
          currentStatus={movingJob.status}
          moduleType={jobType}
        />
      )}
      </div>
      {jobType === "express_job" && <JobDrawer open={createOpen} onOpenChange={setCreateOpen} jobType="express_job" />}
      {jobType === "service_job" && <BookingDrawer open={createOpen} onClose={() => setCreateOpen(false)} />}
      {intakeJobId && <CheckInDialog jobId={intakeJobId} open onOpenChange={open => { if (!open) setIntakeJobId(null); }}
        onSuccess={() => navigate(`/jobs/${intakeJobId}?tenant=${encodeURIComponent(tenant)}`)} />}
    </div>
  );
}
