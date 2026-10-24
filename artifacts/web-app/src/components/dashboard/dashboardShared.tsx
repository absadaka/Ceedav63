import { Link } from "wouter";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

export interface BookingRow {
  id: string; ref: string; status: string; scheduled_at: string;
  duration_min: number; source: string; notes: string | null;
  client_name: string | null; client_phone: string | null;
  vehicle_plate: string | null; vehicle_make: string | null; vehicle_model: string | null;
  advisor_name: string | null;
}
export interface JobRow {
  id: string; ref: string; status: string; priority: string;
  bay: string | null; started_at: string | null; created_at: string;
  customer_concern: string | null; client_name: string | null;
  vehicle_plate: string | null; vehicle_make: string | null; vehicle_model: string | null;
  technician_name: string | null; advisor_name: string | null;
}
export interface QuotationRow {
  id: string; ref: string; status: string; total: string; created_at: string;
  expires_at: string | null; client_name: string | null; advisor_name: string | null;
}
export interface InvoiceRow {
  id: string; ref: string; status: string; total: string; paid_amount: string;
  due_at: string | null; created_at: string; client_name: string | null;
}
export interface TechRow { id: string; name: string; active_count: number | string; completed_today: number | string; }
export interface ActivityRow {
  id: string; from_status: string | null; to_status: string;
  created_at: string; job_ref: string; changed_by_name: string | null;
}
export interface DashboardData {
  currency: string;
  kpis: {
    bookings_today: number; active_jobs: number; revenue_month: string;
    unpaid_invoices_count: number; unpaid_invoices_total: string;
  };
  revenue: { today: string; week: string; month: string };
  bookings_today: BookingRow[];
  active_jobs: JobRow[];
  pending_quotations: QuotationRow[];
  unpaid_invoices: InvoiceRow[];
  technician_workload: TechRow[];
  recent_activity: ActivityRow[];
}

/** API row limits from routes/dashboard.ts — lists may be truncated at these sizes. */
export const LIMITS = { bookings: 20, jobs: 20, quotes: 10, invoices: 10 };

export const JOB_STATUS: Record<string, { label: string; dot: string; cls: string }> = {
  new:           { label: "New",               dot: "bg-slate-400",   cls: "bg-slate-100 text-slate-700" },
  waiting:       { label: "Checked-in",        dot: "bg-yellow-500",  cls: "bg-yellow-50 text-yellow-800" },
  on_hold:       { label: "Inspection",        dot: "bg-indigo-500",  cls: "bg-indigo-50 text-indigo-700" },
  qc:            { label: "Estimation",        dot: "bg-blue-500",    cls: "bg-blue-50 text-blue-700" },
  in_progress:   { label: "Work started",      dot: "bg-amber-500",   cls: "bg-amber-50 text-amber-800" },
  waiting_parts: { label: "Waiting for parts", dot: "bg-purple-500",  cls: "bg-purple-50 text-purple-700" },
  completed:     { label: "Work done",         dot: "bg-emerald-500", cls: "bg-emerald-50 text-emerald-700" },
  delivered:     { label: "Delivered",         dot: "bg-teal-500",    cls: "bg-teal-50 text-teal-700" },
};
export const BOOKING_STATUS: Record<string, { label: string; cls: string }> = {
  pending:     { label: "Pending",     cls: "bg-muted text-muted-foreground" },
  confirmed:   { label: "Confirmed",   cls: "bg-blue-50 text-blue-700" },
  checked_in:  { label: "Checked in",  cls: "bg-amber-50 text-amber-800" },
  in_progress: { label: "In progress", cls: "bg-violet-50 text-violet-700" },
  completed:   { label: "Completed",   cls: "bg-emerald-50 text-emerald-700" },
  cancelled:   { label: "Cancelled",   cls: "bg-muted text-muted-foreground line-through" },
  no_show:     { label: "No show",     cls: "bg-red-50 text-red-700" },
};
export const QUOTE_STATUS: Record<string, { label: string; cls: string }> = {
  draft:  { label: "Draft",  cls: "bg-muted text-muted-foreground" },
  sent:   { label: "Sent",   cls: "bg-blue-50 text-blue-700" },
  viewed: { label: "Viewed", cls: "bg-violet-50 text-violet-700" },
};
export const INV_STATUS: Record<string, { label: string; cls: string }> = {
  sent:    { label: "Sent",    cls: "bg-blue-50 text-blue-700" },
  partial: { label: "Partial", cls: "bg-amber-50 text-amber-800" },
  overdue: { label: "Overdue", cls: "bg-red-50 text-red-700 font-semibold" },
};

export function Pill({ map, status }: { map: Record<string, { label: string; cls: string }>; status: string }) {
  const s = map[status] ?? { label: status.replace(/_/g, " "), cls: "bg-muted text-muted-foreground" };
  return <span className={cn("inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-medium whitespace-nowrap", s.cls)}>{s.label}</span>;
}

export function money(val: string | number, currency = "AED", compact = false): string {
  const n = Number(val);
  if (!Number.isFinite(n)) return "—";
  return `${currency} ${n.toLocaleString("en-AE", compact
    ? { maximumFractionDigits: 0 }
    : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
export function relativeTime(ts: string): string {
  const m = Math.floor((Date.now() - new Date(ts).getTime()) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}
export function durationSince(ts: string): string {
  const m = Math.max(0, Math.floor((Date.now() - new Date(ts).getTime()) / 60_000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d`;
}
export function timeStr(ts: string): string {
  return new Date(ts).toLocaleTimeString("en-AE", { hour: "2-digit", minute: "2-digit", hour12: true });
}
export function vehicleName(r: { vehicle_make: string | null; vehicle_model: string | null }): string | null {
  return [r.vehicle_make, r.vehicle_model].filter(Boolean).join(" ") || null;
}
export function outstanding(inv: InvoiceRow): number {
  return Math.max(0, Number(inv.total) - Number(inv.paid_amount));
}
export function isOverdue(inv: InvoiceRow): boolean {
  return inv.status === "overdue" || (!!inv.due_at && new Date(inv.due_at) < new Date());
}

export function Plate({ plate }: { plate: string | null }) {
  if (!plate) return null;
  return (
    <span className="inline-flex items-center rounded border border-foreground/15 bg-background px-1.5 py-px font-mono text-[11px] font-semibold tracking-wider text-foreground">
      {plate}
    </span>
  );
}

export function Panel({
  title, sub, href, linkLabel, right, children, className, testId,
}: {
  title: string; sub?: string; href?: string; linkLabel?: string; right?: React.ReactNode;
  children: React.ReactNode; className?: string; testId?: string;
}) {
  return (
    <section data-testid={testId} className={cn("rounded-xl border border-border bg-card flex flex-col min-w-0", className)}>
      <header className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4 pb-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground tracking-tight">{title}</h2>
          {sub && <p className="text-xs text-muted-foreground mt-0.5">{sub}</p>}
        </div>
        <div className="flex items-center gap-2">
          {right}
          {href && (
            <Link href={href} data-testid={`link-${testId ?? title}`} className="text-xs font-medium text-muted-foreground hover:text-primary inline-flex items-center gap-1 transition-colors">
              {linkLabel ?? "View all"}<ArrowRight className="w-3 h-3" />
            </Link>
          )}
        </div>
      </header>
      <div className="flex-1 min-h-0">{children}</div>
    </section>
  );
}

export function FilterChips<T extends string>({
  options, value, onChange, testId,
}: { options: { key: T; label: string; count: number }[]; value: T; onChange: (v: T) => void; testId: string }) {
  return (
    <div className="flex gap-1.5 overflow-x-auto px-4 pb-3 -mt-1 [scrollbar-width:none]">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          aria-pressed={value === o.key}
          data-testid={`${testId}-${o.key}`}
          onClick={() => onChange(o.key)}
          className={cn(
            "shrink-0 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
            value === o.key ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-muted-foreground hover:text-foreground hover:border-foreground/30",
          )}
        >
          {o.label}
          <span className={cn("tabular-nums text-[10px] rounded-full px-1.5", value === o.key ? "bg-primary-foreground/20" : "bg-muted")}>{o.count}</span>
        </button>
      ))}
    </div>
  );
}

export function Empty({ title, sub, action }: { title: string; sub?: string; action?: React.ReactNode }) {
  return (
    <div className="mx-4 mb-4 rounded-lg border border-dashed border-border px-4 py-8 text-center">
      <p className="text-sm font-medium text-foreground">{title}</p>
      {sub && <p className="text-xs text-muted-foreground mt-1">{sub}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function TruncNote({ shown, limit, label }: { shown: number; limit: number; label: string }) {
  if (shown < limit) return null;
  return <p className="px-4 pb-3 text-[11px] text-muted-foreground">Showing the first {limit} {label}. Open the full list for everything.</p>;
}
