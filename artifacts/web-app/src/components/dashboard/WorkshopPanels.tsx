import { useMemo, useState } from "react";
import { Link } from "wouter";
import { AlertTriangle, Clock, PackageSearch, ReceiptText, FileText, UserX, ChevronRight, CircleCheck } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  type DashboardData, type JobRow, type BookingRow, LIMITS, JOB_STATUS, BOOKING_STATUS, QUOTE_STATUS, INV_STATUS,
  Pill, Plate, Panel, FilterChips, Empty, TruncNote, money, relativeTime, durationSince, timeStr, vehicleName,
  outstanding, isOverdue,
} from "./dashboardShared";

type Can = (m: "jobs" | "bookings" | "quotations" | "invoices" | "team" | "customers") => boolean;

export function RowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="px-4 pb-4 space-y-3">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="h-9 w-9 rounded-lg" />
          <div className="flex-1 space-y-1.5"><Skeleton className="h-3 w-2/5" /><Skeleton className="h-2.5 w-3/5" /></div>
          <Skeleton className="h-4 w-14" />
        </div>
      ))}
    </div>
  );
}

/* ── Needs attention: ranked queue derived only from returned records ── */
interface AttnItem { id: string; tone: "red" | "amber" | "blue"; icon: React.ElementType; title: string; detail: string; href: string; }

export function AttentionQueue({ data, can }: { data: DashboardData; can: Can }) {
  const items = useMemo(() => {
    const out: AttnItem[] = [];
    if (can("jobs")) {
      data.active_jobs.filter((j) => j.priority === "urgent").forEach((j) => out.push({
        id: `u-${j.id}`, tone: "red", icon: AlertTriangle, href: `/jobs/${j.id}`,
        title: `Urgent · ${j.ref}${j.vehicle_plate ? ` · ${j.vehicle_plate}` : ""}`,
        detail: j.customer_concern ?? `${vehicleName(j) ?? "Vehicle"} for ${j.client_name ?? "customer"}`,
      }));
    }
    if (can("invoices")) {
      data.unpaid_invoices.filter(isOverdue).forEach((inv) => out.push({
        id: `i-${inv.id}`, tone: "red", icon: ReceiptText, href: `/invoices/${inv.id}`,
        title: `Overdue · ${inv.ref}`,
        detail: `${money(outstanding(inv), data.currency)} owed by ${inv.client_name ?? "customer"}${inv.due_at ? `, due ${new Date(inv.due_at).toLocaleDateString("en-AE", { day: "numeric", month: "short" })}` : ""}`,
      }));
    }
    if (can("jobs")) {
      data.active_jobs.filter((j) => j.status === "waiting_parts").forEach((j) => out.push({
        id: `p-${j.id}`, tone: "amber", icon: PackageSearch, href: `/jobs/${j.id}`,
        title: `Waiting for parts · ${j.ref}`,
        detail: `${vehicleName(j) ?? "Vehicle"}${j.started_at ? `, started ${relativeTime(j.started_at)}` : ""}`,
      }));
      data.active_jobs.filter((j) => !j.technician_name).forEach((j) => out.push({
        id: `t-${j.id}`, tone: "amber", icon: UserX, href: `/jobs/${j.id}`,
        title: `No technician · ${j.ref}`, detail: `${vehicleName(j) ?? "Vehicle"} in ${JOB_STATUS[j.status]?.label.toLowerCase() ?? j.status}`,
      }));
    }
    if (can("quotations")) {
      data.pending_quotations.filter((q) => q.expires_at && new Date(q.expires_at).getTime() - Date.now() < 2 * 86_400_000).forEach((q) => out.push({
        id: `q-${q.id}`, tone: "blue", icon: FileText, href: `/quotations/${q.id}`,
        title: `${new Date(q.expires_at!) < new Date() ? "Expired" : "Expiring soon"} · ${q.ref}`,
        detail: `${money(q.total, data.currency)} for ${q.client_name ?? "customer"}`,
      }));
    }
    return out;
  }, [data, can]);

  const tone = {
    red: "border-l-red-500 [&_.ic]:bg-red-50 [&_.ic]:text-red-600",
    amber: "border-l-amber-500 [&_.ic]:bg-amber-50 [&_.ic]:text-amber-700",
    blue: "border-l-blue-500 [&_.ic]:bg-blue-50 [&_.ic]:text-blue-600",
  };

  return (
    <Panel testId="panel-attention" title="Needs attention" sub={items.length ? `${items.length} item${items.length === 1 ? "" : "s"} from the records loaded on this page` : "Checked against the records loaded on this page"}>
      {items.length === 0 ? (
        <div className="mx-4 mb-4 flex items-center gap-3 rounded-lg bg-emerald-50 px-4 py-4 text-emerald-800">
          <CircleCheck className="w-5 h-5 shrink-0" />
          <p className="text-sm">Nothing flagged. No urgent jobs, parts delays, overdue invoices or expiring quotes in view.</p>
        </div>
      ) : (
        <ul className="px-4 pb-4 space-y-2 max-h-[340px] overflow-y-auto">
          {items.slice(0, 12).map((it) => (
            <li key={it.id}>
              <Link href={it.href} data-testid={`link-attention-${it.id}`} className={cn("group flex items-center gap-3 rounded-lg border border-border border-l-[3px] bg-background p-2.5 hover:bg-muted/50 transition-colors", tone[it.tone])}>
                <span className="ic w-8 h-8 rounded-md flex items-center justify-center shrink-0"><it.icon className="w-4 h-4" /></span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[13px] font-semibold text-foreground truncate">{it.title}</span>
                  <span className="block text-xs text-muted-foreground truncate">{it.detail}</span>
                </span>
                <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:translate-x-0.5 transition-transform" />
              </Link>
            </li>
          ))}
          {items.length > 12 && <li className="text-[11px] text-muted-foreground pt-1">+{items.length - 12} more flagged</li>}
        </ul>
      )}
    </Panel>
  );
}

/* ── Shop floor: active jobs with status filter ── */
type JobFilter = "all" | "urgent" | "waiting" | "in_progress" | "waiting_parts" | "review";
const JOB_FILTERS: { key: JobFilter; label: string; test: (j: JobRow) => boolean }[] = [
  { key: "all", label: "All", test: () => true },
  { key: "urgent", label: "Urgent / high", test: (j) => j.priority === "urgent" || j.priority === "high" },
  { key: "waiting", label: "Checked-in", test: (j) => j.status === "waiting" },
  { key: "review", label: "Inspection / estimate", test: (j) => j.status === "on_hold" || j.status === "qc" },
  { key: "in_progress", label: "Work started", test: (j) => j.status === "in_progress" },
  { key: "waiting_parts", label: "Parts", test: (j) => j.status === "waiting_parts" },
];

export function ShopFloor({ jobs }: { jobs: JobRow[] }) {
  const [f, setF] = useState<JobFilter>("all");
  const opts = JOB_FILTERS.map((o) => ({ key: o.key, label: o.label, count: jobs.filter(o.test).length })).filter((o) => o.key === "all" || o.count > 0);
  const rows = jobs.filter(JOB_FILTERS.find((o) => o.key === f)!.test);
  return (
    <Panel testId="panel-jobs" title="On the shop floor" sub="Active jobs, most urgent first" href="/jobs" linkLabel="All jobs">
      {jobs.length > 0 && <FilterChips testId="filter-jobs" options={opts} value={f} onChange={(v: JobFilter) => setF(v)} />}
      {jobs.length === 0 ? (
        <Empty title="No vehicles in the workshop" sub="Active jobs appear here once a vehicle is checked in." />
      ) : (
        <ul className="divide-y divide-border border-t border-border">
          {rows.map((j) => {
            const st = JOB_STATUS[j.status];
            return (
              <li key={j.id}>
                <Link href={`/jobs/${j.id}`} data-testid={`row-job-${j.id}`} className="grid grid-cols-[auto_1fr_auto] items-center gap-3 px-4 py-3 hover:bg-muted/40 transition-colors">
                  <span className={cn("w-1 self-stretch rounded-full", j.priority === "urgent" ? "bg-red-500" : j.priority === "high" ? "bg-orange-400" : "bg-transparent")} />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-semibold text-foreground">{vehicleName(j) ?? j.ref}</span>
                      <Plate plate={j.vehicle_plate} />
                      {(j.priority === "urgent" || j.priority === "high") && (
                        <span className={cn("text-[10px] font-bold uppercase tracking-wider", j.priority === "urgent" ? "text-red-600" : "text-orange-600")}>{j.priority}</span>
                      )}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground truncate">
                      {j.ref} · {j.client_name ?? "No customer"} · {j.technician_name ?? <span className="text-amber-700 font-medium">Unassigned</span>}{j.bay ? ` · Bay ${j.bay}` : ""}
                    </span>
                    {j.customer_concern && <span className="mt-0.5 block text-xs text-foreground/70 truncate">{j.customer_concern}</span>}
                  </span>
                  <span className="flex flex-col items-end gap-1">
                    <span className={cn("inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded text-[11px] font-medium whitespace-nowrap", st?.cls ?? "bg-muted text-muted-foreground")}>
                      <span className={cn("w-1.5 h-1.5 rounded-full", st?.dot ?? "bg-muted-foreground")} />{st?.label ?? j.status}
                    </span>
                    <span className="text-[11px] text-muted-foreground tabular-nums inline-flex items-center gap-1"><Clock className="w-3 h-3" />{durationSince(j.started_at ?? j.created_at)}</span>
                  </span>
                </Link>
              </li>
            );
          })}
          {rows.length === 0 && <li className="px-4 py-6 text-center text-xs text-muted-foreground">No jobs match this filter.</li>}
        </ul>
      )}
      <div className="pt-2"><TruncNote shown={jobs.length} limit={LIMITS.jobs} label="active jobs" /></div>
    </Panel>
  );
}

/* ── Today's bookings timeline ── */
type BkFilter = "upcoming" | "arrived" | "all";
export function TodayBookings({ bookings, onNew, canCreate }: { bookings: BookingRow[]; onNew: () => void; canCreate: boolean }) {
  const [f, setF] = useState<BkFilter>("upcoming");
  const isUp = (b: BookingRow) => b.status === "pending" || b.status === "confirmed";
  const isArr = (b: BookingRow) => b.status === "checked_in" || b.status === "in_progress" || b.status === "completed";
  const rows = bookings.filter(f === "all" ? () => true : f === "upcoming" ? isUp : isArr);
  const now = Date.now();
  const nextId = bookings.find((b) => isUp(b) && new Date(b.scheduled_at).getTime() >= now - 15 * 60_000)?.id;
  return (
    <Panel testId="panel-bookings" title="Today's arrivals" sub="Bookings scheduled for today" href="/bookings" linkLabel="Calendar">
      {bookings.length > 0 && (
        <FilterChips testId="filter-bookings" value={f} onChange={(v: BkFilter) => setF(v)} options={[
          { key: "upcoming", label: "Expected", count: bookings.filter(isUp).length },
          { key: "arrived", label: "Arrived", count: bookings.filter(isArr).length },
          { key: "all", label: "All", count: bookings.length },
        ]} />
      )}
      {bookings.length === 0 ? (
        <Empty title="No bookings today" sub="A quiet day for appointments."
          action={canCreate ? <button type="button" data-testid="button-empty-new-booking" onClick={onNew} className="text-xs font-semibold text-primary hover:underline">Add a booking</button> : undefined} />
      ) : (
        <ol className="relative px-4 pb-3">
          {rows.map((b) => {
            const late = isUp(b) && new Date(b.scheduled_at).getTime() < now - 15 * 60_000;
            return (
              <li key={b.id} className="relative pl-16 pb-3 last:pb-1">
                <span className={cn("absolute left-0 top-0.5 text-xs font-semibold tabular-nums", late ? "text-red-600" : "text-foreground")}>{timeStr(b.scheduled_at)}</span>
                <span className={cn("absolute left-[52px] top-1.5 w-2 h-2 rounded-full ring-4 ring-card", b.id === nextId ? "bg-primary" : late ? "bg-red-500" : "bg-border")} />
                <Link href={`/bookings/${b.id}`} data-testid={`row-booking-${b.id}`} className={cn("block rounded-lg border px-3 py-2 hover:bg-muted/40 transition-colors", b.id === nextId ? "border-primary/40 bg-primary/5" : "border-border")}>
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-semibold text-foreground truncate">{b.client_name ?? "Walk-in"}</span>
                    <Plate plate={b.vehicle_plate} />
                    <span className="ml-auto"><Pill map={BOOKING_STATUS} status={b.status} /></span>
                  </span>
                  <span className="block text-xs text-muted-foreground mt-0.5 truncate">
                    {[vehicleName(b), `${b.duration_min} min`, b.advisor_name].filter(Boolean).join(" · ")}
                    {b.id === nextId && <span className="text-primary font-semibold"> · Next up</span>}
                    {late && <span className="text-red-600 font-semibold"> · Not arrived</span>}
                  </span>
                </Link>
              </li>
            );
          })}
          {rows.length === 0 && <li className="py-4 text-center text-xs text-muted-foreground">Nothing in this view.</li>}
        </ol>
      )}
      <TruncNote shown={bookings.length} limit={LIMITS.bookings} label="bookings" />
    </Panel>
  );
}

/* ── Money: honest revenue summary + receivables ── */
export function MoneyPanel({ data, canQuotes, canInvoices }: { data: DashboardData; canQuotes: boolean; canInvoices: boolean }) {
  const cur = data.currency;
  return (
    <div className="space-y-4">
      {canInvoices && (
        <Panel testId="panel-revenue" title="Payments collected" sub="Sum of invoice payments recorded in each period">
          <dl className="grid grid-cols-3 border-t border-border">
            {([["Today", data.revenue.today], ["This week", data.revenue.week], ["This month", data.revenue.month]] as const).map(([l, v], i) => (
              <div key={l} className={cn("px-4 py-3", i > 0 && "border-l border-border")}>
                <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">{l}</dt>
                <dd data-testid={`text-revenue-${i}`} className="mt-1 text-base sm:text-lg font-semibold tabular-nums text-foreground">{money(v, cur, true)}</dd>
              </div>
            ))}
          </dl>
          <p className="px-4 py-2 text-[11px] text-muted-foreground border-t border-border">Week starts Sunday. Based on payment date.</p>
        </Panel>
      )}
      {canInvoices && (
        <Panel testId="panel-invoices" title="Awaiting payment" href="/invoices" linkLabel="Invoices"
          sub={`${data.kpis.unpaid_invoices_count} unpaid · ${money(data.kpis.unpaid_invoices_total, cur)} outstanding in total`}>
          {data.unpaid_invoices.length === 0 ? <Empty title="All invoices settled" /> : (
            <ul className="divide-y divide-border border-t border-border">
              {data.unpaid_invoices.map((inv) => (
                <li key={inv.id}>
                  <Link href={`/invoices/${inv.id}`} data-testid={`row-invoice-${inv.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/40 transition-colors">
                    <span className="flex-1 min-w-0">
                      <span className="block text-[13px] font-medium text-foreground truncate">{inv.client_name ?? "Unknown customer"}</span>
                      <span className="block text-[11px] text-muted-foreground">{inv.ref}{inv.due_at ? ` · due ${new Date(inv.due_at).toLocaleDateString("en-AE", { day: "numeric", month: "short" })}` : ""}</span>
                    </span>
                    <span className="text-right">
                      <span className={cn("block text-[13px] font-semibold tabular-nums", isOverdue(inv) ? "text-red-600" : "text-foreground")}>{money(outstanding(inv), cur)}</span>
                      <Pill map={INV_STATUS} status={isOverdue(inv) ? "overdue" : inv.status} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <div className="pt-2"><TruncNote shown={data.unpaid_invoices.length} limit={LIMITS.invoices} label="unpaid invoices (oldest due first)" /></div>
        </Panel>
      )}
      {canQuotes && (
        <Panel testId="panel-quotes" title="Quotes waiting on a decision" href="/quotations" linkLabel="Quotations"
          sub={data.pending_quotations.length >= LIMITS.quotes ? `Latest ${LIMITS.quotes} shown` : `${data.pending_quotations.length} open`}>
          {data.pending_quotations.length === 0 ? <Empty title="No open quotes" sub="Draft, sent and viewed quotes show here." /> : (
            <ul className="divide-y divide-border border-t border-border">
              {data.pending_quotations.map((q) => (
                <li key={q.id}>
                  <Link href={`/quotations/${q.id}`} data-testid={`row-quote-${q.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/40 transition-colors">
                    <span className="flex-1 min-w-0">
                      <span className="block text-[13px] font-medium text-foreground truncate">{q.client_name ?? "Unknown customer"}</span>
                      <span className="block text-[11px] text-muted-foreground">{q.ref} · {relativeTime(q.created_at)}{q.advisor_name ? ` · ${q.advisor_name}` : ""}</span>
                    </span>
                    <span className="text-right">
                      <span className="block text-[13px] font-semibold tabular-nums text-foreground">{money(q.total, cur)}</span>
                      <Pill map={QUOTE_STATUS} status={q.status} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}
    </div>
  );
}

/* ── Technician load ── */
export function TechLoad({ data, canTeam }: { data: DashboardData; canTeam: boolean }) {
  const techs = data.technician_workload.map((t) => ({ ...t, a: Number(t.active_count), d: Number(t.completed_today) }));
  const max = Math.max(1, ...techs.map((t) => t.a + t.d));
  return (
    <Panel testId="panel-techs" title="Technician load" sub="Open jobs and jobs completed today" href={canTeam ? "/team" : undefined} linkLabel="Team">
      {techs.length === 0 ? <Empty title="No active technicians" sub="Add technicians in Team to assign jobs." /> : (
        <ul className="px-4 pb-4 space-y-3">
          {techs.map((t) => (
            <li key={t.id} data-testid={`row-tech-${t.id}`}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[13px] font-medium text-foreground truncate">{t.name}</span>
                <span className="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
                  <span className="font-semibold text-foreground">{t.a}</span> open · {t.d} done
                </span>
              </div>
              <div className="mt-1.5 flex h-2 rounded-full bg-muted overflow-hidden">
                <span className="bg-primary" style={{ width: `${(t.a / max) * 100}%` }} />
                <span className="bg-emerald-500" style={{ width: `${(t.d / max) * 100}%` }} />
              </div>
              {t.a === 0 && t.d === 0 && <p className="text-[11px] text-emerald-700 mt-1">Free to take a job</p>}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function ActivityFeed({ data }: { data: DashboardData }) {
  const lbl = (s: string | null) => (s ? JOB_STATUS[s]?.label ?? s.replace(/_/g, " ") : "created");
  return (
    <Panel testId="panel-activity" title="Recent job movement" sub="Latest status changes">
      {data.recent_activity.length === 0 ? <Empty title="No activity yet" /> : (
        <ol className="px-4 pb-4 space-y-2.5">
          {data.recent_activity.slice(0, 8).map((a) => (
            <li key={a.id} className="flex gap-3 text-xs">
              <span className="w-14 shrink-0 text-muted-foreground tabular-nums">{relativeTime(a.created_at)}</span>
              <span className="min-w-0 text-foreground/80">
                <span className="font-semibold text-foreground">{a.job_ref}</span> {lbl(a.from_status)} <span className="text-muted-foreground">to</span> <span className="font-medium text-foreground">{lbl(a.to_status)}</span>
                {a.changed_by_name && <span className="text-muted-foreground"> · {a.changed_by_name}</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
