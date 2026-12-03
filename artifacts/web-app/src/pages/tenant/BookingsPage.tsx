import { useState, useCallback, useEffect, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import {
  CalendarCheck, Plus, Search, Calendar, Clock,
  User, Car, ChevronRight, MoreHorizontal, CheckCircle2, List,
} from "lucide-react";
import { Button }   from "@/components/ui/button";
import { Input }    from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import BookingDrawer, { type BookingRow } from "@/components/BookingDrawer";
import { CheckInDialog } from "@/components/check-in/CheckInDialog";
import { DayCalendar, MonthCalendar, WeekCalendar } from "./BookingCalendars";
import { cn } from "@/lib/utils";
import { ExpressBookingIcon } from "@/components/ExpressBookingIcon";

import { getTenantSlug } from "@/lib/tenant";
import { getSession } from "@/hooks/useAuth";
const TENANT = getTenantSlug();
const API     = import.meta.env.BASE_URL.replace(/\/$/, "");

class BookingRequestError extends Error {
  constructor(public status: number) {
    super(`Failed to load bookings (${status})`);
  }
}

const STATUS_META: Record<string, { label: string; color: string; dot: string }> = {
  pending:     { label: "New Booking", color: "bg-[#fff0d8] text-[#754513] border-[#f4ca84]", dot: "bg-[#d18a35]" },
  confirmed:   { label: "Confirmed",   color: "bg-[#c9efd6] text-[#14512c] border-[#3fae6a]", dot: "bg-[#3fae6a]" },
  checked_in:  { label: "Checked In",  color: "bg-[#cfdcfb] text-[#1d3a78] border-[#4f7fe0]", dot: "bg-[#4f7fe0]" },
  completed:   { label: "Completed",   color: "bg-[#8fdcab] text-[#0b3d1e] border-[#15803d]", dot: "bg-[#15803d]" },
  cancelled:   { label: "Cancelled",   color: "bg-[#fcd4d4] text-[#7f1d1d] border-[#dc2626]", dot: "bg-[#dc2626]" },
};

const SOURCE_LABEL: Record<string, string> = {
  phone: "Phone", walk_in: "Walk-in", online: "Online", whatsapp: "WhatsApp", referral: "Referral",
};

const DATE_PRESETS = [
  { value: "today",     label: "Today" },
  { value: "tomorrow",  label: "Tomorrow" },
  { value: "this_week", label: "This week" },
  { value: "all",       label: "All dates" },
];

function d0(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function dateRange(preset: string): { date_from?: string; date_to?: string } {
  const now = new Date();
  if (preset === "today") {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return { date_from: d0(start), date_to: d0(new Date(start.getTime() + 86400000)) };
  }
  if (preset === "tomorrow") {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    return { date_from: d0(start), date_to: d0(new Date(start.getTime() + 86400000)) };
  }
  if (preset === "this_week") {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
    return { date_from: d0(start), date_to: d0(new Date(start.getTime() + 7 * 86400000)) };
  }
  return {};
}

function monthRange(year: number, month: number) {
  const start = new Date(year, month, 1);
  const end   = new Date(year, month + 1, 1);
  return { date_from: d0(start), date_to: d0(end) };
}

function weekRange(date: Date) {
  const day = date.getDay();
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate() - day);
  const end   = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
  return { date_from: d0(start), date_to: d0(end) };
}

function dayRange(date: Date) {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const end   = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
  return { date_from: d0(start), date_to: d0(end) };
}

function fmt(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })
    + " · " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

function StatCard({ label, value, color }: { label: string; value: number | string; color: string }) {
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-xl border border-[#dfe2f1] bg-white px-3 py-3 sm:px-5 sm:py-4">
      <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-bold tabular-nums sm:h-11 sm:w-11 sm:text-lg", color)} data-testid={`text-bookings-${label.toLowerCase().replaceAll(" ", "-")}`}>{value}</span>
      <span className="text-xs font-semibold text-[#596185] sm:text-sm">{label}</span>
    </div>
  );
}

/* ─── Main Page ─────────────────────────────────────────────────────────── */
export default function BookingsPage() {
  const [, navigate] = useLocation();
  const qc = useQueryClient();

  const [viewMode,     setViewMode]     = useState<"list" | "calendar">("calendar");
  const [calMode,      setCalMode]      = useState<"day" | "week" | "month">("week");
  const [search,       setSearch]       = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [datePreset,   setDatePreset]   = useState("all");
  const [calDate,      setCalDate]      = useState(() => new Date());
  const [autoSelectedDate, setAutoSelectedDate] = useState(false);
  const dateChosenByUser = useRef(false);
  const [drawerOpen,   setDrawerOpen]   = useState(false);
  const [editing,      setEditing]      = useState<BookingRow | null>(null);
  const [intakeJobId,  setIntakeJobId]  = useState<string | null>(null);

  const calYear  = calDate.getFullYear();
  const calMonth = calDate.getMonth();

  // Find a real booked day for the initial day calendar, without changing a date
  // the user has already selected. If no future bookings exist, show the latest one.
  const { data: firstBookedDay } = useQuery({
    queryKey: ["bookings-initial-day", TENANT],
    enabled: !!getSession(),
    staleTime: 60_000,
    retry: (failures, error) => !(error instanceof BookingRequestError && error.status === 401) && failures < 2,
    queryFn: async () => {
      const upcomingParams = new URLSearchParams({ tenant: TENANT, date_from: d0(new Date()), limit: "100" });
      const upcomingResponse = await fetch(`${API}/api/bookings?${upcomingParams}`);
      if (!upcomingResponse.ok) throw new BookingRequestError(upcomingResponse.status);
      const upcoming: { rows: BookingRow[] } = await upcomingResponse.json();
      const next = upcoming.rows
        .filter(row => !row.deleted_at)
        .sort((a, b) => new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime())[0];
      if (next) return next.scheduled_at;

      const latestParams = new URLSearchParams({ tenant: TENANT, limit: "100" });
      const latestResponse = await fetch(`${API}/api/bookings?${latestParams}`);
      if (!latestResponse.ok) throw new BookingRequestError(latestResponse.status);
      const latest: { rows: BookingRow[] } = await latestResponse.json();
      return latest.rows.find(row => !row.deleted_at)?.scheduled_at ?? null;
    },
  });

  useEffect(() => {
    if (!firstBookedDay || dateChosenByUser.current) return;
    const bookedDate = new Date(firstBookedDay);
    if (d0(bookedDate) !== d0(calDate)) {
      setCalDate(bookedDate);
      setAutoSelectedDate(true);
    }
    dateChosenByUser.current = true;
  }, [firstBookedDay, calDate]);

  const range = viewMode === "calendar"
    ? calMode === "month"
      ? monthRange(calYear, calMonth)
      : calMode === "week"
      ? weekRange(calDate)
      : dayRange(calDate)
    : dateRange(datePreset);

  const params = new URLSearchParams({
    tenant: TENANT,
    ...(search && viewMode === "list" ? { q: search } : {}),
    ...(statusFilter !== "all" ? { status: statusFilter } : {}),
    ...(range.date_from ? { date_from: range.date_from } : {}),
    ...(range.date_to   ? { date_to:   range.date_to   } : {}),
    limit: "100",
  });

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["bookings", search, statusFilter, datePreset, viewMode, calMode, calYear, calMonth, d0(calDate)],
    queryFn: async () => {
      const response = await fetch(`${API}/api/bookings?${params}`);
      if (!response.ok) throw new BookingRequestError(response.status);
      return response.json();
    },
    retry: (failures, requestError) => !(requestError instanceof BookingRequestError && requestError.status === 401) && failures < 2,
    refetchInterval: 60_000,
  });

  const rows: BookingRow[] = data?.rows ?? [];

  /* ── Period count queries (today / this week / this month) ─────────── */
  function periodParams(from: string, to: string) {
    return new URLSearchParams({ tenant: TENANT, date_from: from, date_to: to, limit: "1" }).toString();
  }

  const now = new Date();
  const todayStr      = d0(new Date(now.getFullYear(), now.getMonth(), now.getDate()));
  const tomorrowStr   = d0(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const weekStartStr  = d0(new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay()));
  const weekEndStr    = d0(new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay() + 7));
  const monthStartStr = d0(new Date(now.getFullYear(), now.getMonth(), 1));
  const monthEndStr   = d0(new Date(now.getFullYear(), now.getMonth() + 1, 1));

  async function periodCount(from: string, to: string): Promise<{ total: number }> {
    const response = await fetch(`${API}/api/bookings?${periodParams(from, to)}`);
    if (!response.ok) throw new Error(`Failed to load booking count (${response.status})`);
    return response.json();
  }
  const { data: todayData }     = useQuery({ queryKey: ["bk-count-today",   TENANT], queryFn: () => periodCount(todayStr, tomorrowStr), refetchInterval: 60_000 });
  const { data: weekData }      = useQuery({ queryKey: ["bk-count-week",    TENANT], queryFn: () => periodCount(weekStartStr, weekEndStr), refetchInterval: 60_000 });
  const { data: monthData }     = useQuery({ queryKey: ["bk-count-month",   TENANT], queryFn: () => periodCount(monthStartStr, monthEndStr), refetchInterval: 60_000 });

  const countToday = todayData?.total  ?? "—";
  const countWeek  = weekData?.total   ?? "—";
  const countMonth = monthData?.total  ?? "—";

  const transition = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string; openJob?: boolean }) =>
      fetch(`${API}/api/bookings/${id}/status?tenant=${TENANT}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      }).then(async r => {
        const result = await r.json();
        if (!r.ok) throw new Error(result.error || "Could not update booking status.");
        return result;
      }),
    onSuccess: (result, variables) => {
      for (const key of ["bookings", "jobs", "jobs-kanban", "dashboard"]) void qc.invalidateQueries({ queryKey: [key] });
      void qc.invalidateQueries({ queryKey: ["booking", variables.id] });
      if (variables.status === "confirmed" && result.job) {
        const express = result.job.type === "express_job";
        const path = `${express ? "/express-jobs" : "/jobs"}/${result.job.id}?tenant=${encodeURIComponent(TENANT)}`;
        toast.success(express ? "Booking confirmed — Express card ready" : "Booking confirmed — Job Card ready under New", { action: { label: express ? "View Express" : "View Job Card", onClick: () => navigate(path) } });
        if (variables.openJob) navigate(path);
      } else toast.success("Status updated");
    },
    onError: (e: any) => toast.error(e.message),
  });

  const deleteBk = useMutation({
    mutationFn: (id: string) =>
      fetch(`${API}/api/bookings/${id}?tenant=${TENANT}`, { method: "DELETE" }).then(r => r.json()),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["bookings"] }); toast.success("Booking deleted"); },
  });

  const handleCheckIn = useCallback(async (row: BookingRow) => {
    try {
      const { checkInBooking, needsVehicleIntake } = await import("@/lib/bookingCheckIn");
      const result = await checkInBooking(`${API}/api/bookings/${row.id}/status?tenant=${TENANT}`);
      for (const key of ["bookings", "jobs", "jobs-kanban", "quick-repairs-kanban", "dashboard"]) qc.invalidateQueries({ queryKey: [key] });
      // Open the Job Card's Vehicle Check-In straight away instead of View job → Start Check-in.
      if (needsVehicleIntake(result.job)) { setIntakeJobId(result.job.id); return; }
      toast.success("Booking checked in — job is ready", { action: {
        label: "View job", onClick: () => navigate(`${result.job.type === "quick_repair" ? "/express-jobs/history" : result.job.type === "express_job" ? "/express-jobs" : "/jobs"}/${result.job.id}?tenant=${encodeURIComponent(TENANT)}`),
      } });
    } catch (e: any) { toast.error(e.message); }
  }, [qc, navigate]);

  const handleSearch = useCallback((v: string) => setSearch(v), []);

  const navigateCal = (dir: -1 | 1) => {
    dateChosenByUser.current = true;
    setAutoSelectedDate(false);
    setCalDate(d => {
      if (calMode === "month") return new Date(d.getFullYear(), d.getMonth() + dir, 1);
      if (calMode === "week")  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + dir * 7);
      return new Date(d.getFullYear(), d.getMonth(), d.getDate() + dir);
    });
  };
  const openNew = () => { setEditing(null); setDrawerOpen(true); };

  return (
    <div className="-mx-6 -my-6 min-h-[100dvh] bg-[#f2f3ff] text-[#242b55]">
      <div className="border-b border-[#e5e7f3] bg-white px-5 pb-5 pt-7 sm:px-8 sm:pt-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.16em] text-primary"><span className="h-1.5 w-1.5 rounded-full bg-primary" /> Workshop / Schedule</div>
            <h1 className="text-[28px] font-bold tracking-[-.04em] text-[#1d2355] sm:text-[34px]">Bookings</h1>
            <p className="mt-1 text-sm text-[#6b7192]">A clear view of what’s coming through the workshop.</p>
          </div>
          <Button data-testid="button-new-booking" size="sm" className="h-10 gap-2 rounded-lg px-4 font-semibold" onClick={openNew}>
            <Plus className="h-4 w-4" /> New booking
          </Button>
        </div>
      </div>

      <div className="space-y-5 px-5 py-6 sm:px-8 sm:py-7">

      {/* Stat strip */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-3">
        <StatCard label="Today"      value={countToday} color="bg-[#e5e7ff] text-primary" />
        <StatCard label="This week"  value={countWeek}  color="bg-[#e4edff] text-[#315fbc]" />
        <StatCard label="This month" value={countMonth} color="bg-[#eeebff] text-[#6850b3]" />
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#dfe2f1] bg-white p-2.5 sm:p-3">
        {/* View toggle */}
        <div className="flex items-center rounded-lg border border-[#dfe2f1] bg-[#f5f6ff] p-0.5">
          <button
            className={cn(
              "flex items-center gap-1.5 rounded-md px-3 h-8 text-xs font-semibold transition-colors",
              viewMode === "list" ? "bg-[#e5e7ff] text-primary" : "hover:bg-[#ebedff] text-[#656c8c]",
            )}
            aria-pressed={viewMode === "list"}
            data-testid="button-view-list"
            onClick={() => setViewMode("list")}
          >
            <List className="w-3.5 h-3.5" />List
          </button>
          <button
            className={cn(
              "flex items-center gap-1.5 rounded-md px-3 h-8 text-xs font-semibold transition-colors",
              viewMode === "calendar" ? "bg-[#e5e7ff] text-primary" : "hover:bg-[#ebedff] text-[#656c8c]",
            )}
            aria-pressed={viewMode === "calendar"}
            data-testid="button-view-calendar"
            onClick={() => setViewMode("calendar")}
          >
            <Calendar className="w-3.5 h-3.5" />Calendar
          </button>
        </div>

        {viewMode === "calendar" && (
          <div className="flex items-center rounded-lg border border-[#dfe2f1] bg-[#f5f6ff] p-0.5">
            {(["day", "week", "month"] as const).map(m => (
              <button
                key={m}
                className={cn(
                  "rounded-md px-3 h-8 text-xs font-semibold capitalize transition-colors",
                  calMode === m ? "bg-primary text-white" : "hover:bg-[#ebedff] text-[#656c8c]",
                )}
                aria-pressed={calMode === m}
                data-testid={`button-calendar-${m}`}
                onClick={() => { dateChosenByUser.current = true; setAutoSelectedDate(false); setCalMode(m); }}
              >
                {m === "day" ? "Day" : m === "week" ? "Week" : "Month"}
              </button>
            ))}
          </div>
        )}

        {viewMode === "calendar" && (
          <Button data-testid="button-calendar-today" variant="outline" size="sm" className="h-9 rounded-lg border-[#dfe2f1] bg-white text-xs font-semibold text-[#343d65]" onClick={() => { dateChosenByUser.current = true; setAutoSelectedDate(false); setCalDate(new Date()); }}>
            Today
          </Button>
        )}
        {viewMode === "calendar" && autoSelectedDate && (
          <span className="text-xs text-[#596185]">Showing a day with bookings</span>
        )}

        {viewMode === "list" && (
          <>
            <div className="relative w-full sm:w-60">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
              <Input
                placeholder="Search bookings…"
                aria-label="Search bookings"
                data-testid="input-search-bookings"
                className="pl-9 h-9 rounded-lg border-[#dfe2f1] bg-white text-sm"
                value={search}
                onChange={e => handleSearch(e.target.value)}
              />
            </div>

            <Select value={datePreset} onValueChange={setDatePreset}>
              <SelectTrigger data-testid="select-booking-date" className="h-9 w-36 rounded-lg border-[#dfe2f1] bg-white text-xs">
                <Calendar className="w-3.5 h-3.5 mr-1.5" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DATE_PRESETS.map(p => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </>
        )}

        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger data-testid="select-booking-status" className="h-9 w-36 rounded-lg border-[#dfe2f1] bg-white text-xs"><SelectValue placeholder="All statuses" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {Object.entries(STATUS_META).map(([v, m]) => (
              <SelectItem key={v} value={v}>{m.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* ── Calendar View ── */}
      {isError ? (
        <div className={cn("rounded-2xl border px-6 py-14 text-center", error instanceof BookingRequestError && error.status === 401 ? "border-[#dfe2f1] bg-white" : "border-[#e9cfc6] bg-[#fff8f4]")} role="alert">
          <CalendarCheck className={cn("mx-auto mb-3 h-8 w-8", error instanceof BookingRequestError && error.status === 401 ? "text-primary" : "text-[#af7266]")} />
          {error instanceof BookingRequestError && error.status === 401 ? (
            <>
              <h2 className="font-semibold text-[#1d2355]">Sign in to see your bookings</h2>
              <p className="mt-1 text-sm text-[#6b7192]">Your workshop schedule is private. Sign in to load it.</p>
              <Button className="mt-4" onClick={() => navigate(`/${TENANT}/login`)}>Sign in</Button>
            </>
          ) : (
            <>
              <h2 className="font-semibold text-[#623f39]">We couldn’t load bookings</h2>
              <p className="mt-1 text-sm text-[#926e64]">Check your connection and try again.</p>
              <Button data-testid="button-retry-bookings" variant="outline" className="mt-4" onClick={() => refetch()}>Try again</Button>
            </>
          )}
        </div>
      ) : viewMode === "calendar" ? (
        isLoading ? (
          <div className="rounded-2xl border border-[#dfe2f1] bg-white p-5" aria-label="Loading schedule">
            <Skeleton className="mb-5 h-8 w-56 bg-[#eceeff]" />
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-7">{Array.from({ length: 21 }, (_, i) => <Skeleton key={i} className="h-20 bg-[#eceeff]" />)}</div>
          </div>
        ) : calMode === "month" ? (
          <MonthCalendar
            anchorDate={calDate}
            rows={rows}
            onNavigate={navigateCal}
            onBookingClick={row => navigate(`/bookings/${row.id}`)}
            onNewBooking={openNew}
            onViewAllBookings={() => setViewMode("list")}
          />
        ) : calMode === "week" ? (
          <WeekCalendar
            anchorDate={calDate}
            rows={rows}
            onNavigate={navigateCal}
            onBookingClick={row => navigate(`/bookings/${row.id}`)}
            onNewBooking={openNew}
            onViewAllBookings={() => setViewMode("list")}
          />
        ) : (
          <DayCalendar
            anchorDate={calDate}
            rows={rows}
            onNavigate={navigateCal}
            onBookingClick={row => navigate(`/bookings/${row.id}`)}
            onNewBooking={openNew}
            onViewAllBookings={() => setViewMode("list")}
          />
        )
      ) : (
        /* ── List / Table View ── */
        <div className="overflow-x-auto rounded-2xl border border-[#dfe2f1] bg-white shadow-[0_8px_30px_rgba(29,38,101,.04)]" role="region" aria-label="Booking list" tabIndex={0}>
          <table className="w-full min-w-[660px] text-sm">
            <thead>
              <tr className="border-b border-[#e6e8f4] bg-[#f7f8ff]">
                <th className="text-left px-4 py-2.5 text-xs font-medium text-muted-foreground">Date & time</th>
                <th className="text-left px-4 py-2.5 text-xs font-medium text-muted-foreground">Customer</th>
                <th className="text-left px-4 py-2.5 text-xs font-medium text-muted-foreground hidden md:table-cell">Vehicle</th>
                <th className="text-left px-4 py-2.5 text-xs font-medium text-muted-foreground hidden lg:table-cell">Status</th>
                <th className="text-left px-4 py-2.5 text-xs font-medium text-muted-foreground hidden sm:table-cell">Source</th>
                <th className="text-left px-4 py-2.5 text-xs font-medium text-muted-foreground hidden lg:table-cell">Advisor</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {isLoading
                ? Array.from({ length: 5 }).map((_, i) => (
                    <tr key={i} className="border-b border-border last:border-0">
                      {Array.from({ length: 6 }).map((__, j) => (
                        <td key={j} className="px-4 py-3"><Skeleton className="h-3 w-full" /></td>
                      ))}
                      <td />
                    </tr>
                  ))
                : rows.length === 0
                  ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-20 text-center">
                        <div className="flex flex-col items-center gap-3">
                          <span className="rounded-2xl bg-[#e8eaff] p-4 text-primary"><CalendarCheck className="h-7 w-7" /></span>
                          <p className="text-[15px] font-semibold text-[#1d2355]">No bookings found</p>
                          <p className="text-sm text-[#6b7192]">Try a different date range or create a new booking.</p>
                          <Button size="sm" className="mt-1 gap-1.5" onClick={openNew}>
                            <Plus className="w-4 h-4" />New booking
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )
                  : rows.map(row => {
                    const isDeleted = !!row.deleted_at;
                    const sm = STATUS_META[row.status] ?? { label: row.status, color: "bg-gray-100 text-gray-700 border-gray-200", dot: "bg-gray-400" };
                    return (
                      <tr
                        key={row.id}
                        className={`border-b border-[#e9eaf4] last:border-0 cursor-pointer transition-colors ${isDeleted ? "opacity-50 bg-[#f4f5f9] hover:bg-[#edf0ff]" : "hover:bg-[#f0f2ff]"}`}
                        data-testid={`row-booking-${row.id}`}
                        tabIndex={0}
                        aria-label={`View booking ${row.ref} for ${row.client_name ?? "Walk-in"}`}
                        onClick={() => navigate(`/bookings/${row.id}`)}
                        onKeyDown={e => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); navigate(`/bookings/${row.id}`); } }}
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5 text-xs font-medium">
                            <Clock className="w-3 h-3 text-muted-foreground" />
                            {fmt(row.scheduled_at)}
                          </div>
                          <p className="flex items-center gap-1 text-[11px] text-muted-foreground mt-0.5">
                            <ExpressBookingIcon type={row.booking_type} compact />
                            {row.ref} · {row.duration_min} min
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          {row.client_name
                            ? <div className="flex items-center gap-1.5"><User className="w-3 h-3 text-muted-foreground" /><span className="font-medium">{row.client_name}</span></div>
                            : <span className="text-muted-foreground text-xs italic">Walk-in</span>
                          }
                        </td>
                        <td className="px-4 py-3 hidden md:table-cell">
                          {row.plate_number
                            ? <div className="flex items-center gap-1.5 text-xs"><Car className="w-3 h-3 text-muted-foreground" /><span className="font-mono font-medium">{row.plate_number}</span>{row.vehicle_make ? <span className="text-muted-foreground">· {row.vehicle_make}</span> : null}</div>
                            : <span className="text-muted-foreground text-xs">—</span>
                          }
                        </td>
                        <td className="px-4 py-3 hidden lg:table-cell">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium border ${sm.color}`}>
                              {sm.label}
                            </span>
                            {isDeleted && (
                              <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium border bg-gray-100 text-gray-500 border-gray-300">
                                Deleted
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 hidden sm:table-cell text-xs text-muted-foreground">
                          {SOURCE_LABEL[row.source] ?? row.source}
                        </td>
                        <td className="px-4 py-3 hidden lg:table-cell text-xs text-muted-foreground">
                          {row.advisor_name ?? <span className="italic">Unassigned</span>}
                        </td>
                        <td className="px-4 py-3 text-right" onClick={e => e.stopPropagation()}>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button data-testid={`button-booking-actions-${row.id}`} aria-label={`Actions for ${row.ref}`} variant="ghost" size="icon" className="h-7 w-7">
                                <MoreHorizontal className="w-4 h-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="text-sm w-44">
                              <DropdownMenuItem onClick={() => navigate(`/bookings/${row.id}`)}>
                                <ChevronRight className="w-3.5 h-3.5 mr-2" />View details
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => { setEditing(row); setDrawerOpen(true); }}>
                                Edit booking
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              {row.status === "confirmed" && ["express_job", "quick_repair", "inspection"].includes(row.booking_type ?? "") && (
                                <DropdownMenuItem onClick={() => transition.mutate({ id: row.id, status: "pending" })}>
                                  Set Pending
                                </DropdownMenuItem>
                              )}
                              {row.status === "pending" && (
                                <DropdownMenuItem onClick={() => transition.mutate({ id: row.id, status: "confirmed" })}>
                                  <CheckCircle2 className="w-3.5 h-3.5 mr-2 text-blue-600" />Confirm
                                </DropdownMenuItem>
                              )}
                              {row.status === "confirmed" && !["express_job", "quick_repair", "inspection"].includes(row.booking_type ?? "") && (
                                <DropdownMenuItem onClick={() => transition.mutate({ id: row.id, status: "confirmed", openJob: true })}>
                                  Open Job Card
                                </DropdownMenuItem>
                              )}
                              {(["express_job", "quick_repair", "inspection"].includes(row.booking_type ?? "") || row.status === "checked_in") && ["pending", "confirmed", "checked_in"].includes(row.status) && (
                                <DropdownMenuItem onClick={() => handleCheckIn(row)}>
                                  {row.status === "checked_in" ? "Open / recover job" : "Check in"}
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                className="text-destructive"
                                onClick={() => { if (confirm("Delete this booking?")) deleteBk.mutate(row.id); }}
                              >
                                Delete
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </td>
                      </tr>
                    );
                  })
              }
            </tbody>
          </table>
        </div>
      )}

      <BookingDrawer
        open={drawerOpen}
        onClose={() => { setDrawerOpen(false); setEditing(null); }}
        booking={editing}
      />
      {intakeJobId && <CheckInDialog jobId={intakeJobId} open onOpenChange={open => { if (!open) setIntakeJobId(null); }}
        onSuccess={() => navigate(`/jobs/${intakeJobId}?tenant=${encodeURIComponent(TENANT)}`)} />}
      </div>
    </div>
  );
}
