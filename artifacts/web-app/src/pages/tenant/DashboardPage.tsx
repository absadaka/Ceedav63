import { useState, useEffect, useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Plus, RefreshCw, AlertCircle, CalendarCheck, Wrench, ReceiptText, FileText, Users, Car } from "lucide-react";
import { getTenantSlug, resolveTenant } from "@/lib/tenant";
import { getSession, useAuth } from "@/hooks/useAuth";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import BookingDrawer from "@/components/BookingDrawer";
import { type DashboardData, LIMITS, money } from "@/components/dashboard/dashboardShared";
import {
  AttentionQueue, ShopFloor, TodayBookings, MoneyPanel, TechLoad, ActivityFeed, RowsSkeleton,
} from "@/components/dashboard/WorkshopPanels";

interface Kpi {
  key: string; label: string; value: string | number; sub: string; href: string;
  icon: React.ElementType; tone: string;
}

function capped(n: number, limit: number): string {
  return n >= limit ? `${limit}+` : String(n);
}

function KpiTile({ kpi }: { kpi: Kpi }) {
  return (
    <Link href={kpi.href} data-testid={`card-kpi-${kpi.key}`} className="group rounded-xl border border-border bg-card p-4 hover:border-primary/40 hover:-translate-y-px transition-all">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{kpi.label}</span>
        <span className={cn("w-7 h-7 rounded-md flex items-center justify-center", kpi.tone)}><kpi.icon className="w-3.5 h-3.5" /></span>
      </div>
      <p data-testid={`text-kpi-${kpi.key}`} className="mt-2 text-2xl font-semibold tabular-nums tracking-tight text-foreground">{kpi.value}</p>
      <p className="text-xs text-muted-foreground mt-0.5 truncate">{kpi.sub}</p>
    </Link>
  );
}

export default function DashboardPage() {
  const tenant = getTenantSlug();
  const session = getSession();
  const { can } = useAuth();
  const [resolvedName, setResolvedName] = useState<string | undefined>(undefined);
  const shopName = session?.tenantName ?? resolvedName;
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (!session?.tenantName && tenant) {
      resolveTenant(tenant).then((info) => { if (info) setResolvedName(info.name); });
    }
  }, [tenant, session?.tenantName]);

  const { data, isLoading, error, refetch, isFetching, dataUpdatedAt } = useQuery<DashboardData>({
    queryKey: ["dashboard", tenant],
    queryFn: async () => {
      const res = await fetch(`/api/dashboard?tenant=${tenant}`);
      if (!res.ok) throw new Error("Failed to load dashboard");
      return res.json();
    },
    staleTime: 60_000,
    refetchInterval: 120_000,
  });

  const canFn = useCallback((m: Parameters<typeof can>[0]) => can(m), [session?.role]); // eslint-disable-line react-hooks/exhaustive-deps
  const canBook = can("bookings");
  const canJobs = can("jobs");
  const canInv = can("invoices");
  const canQuotes = can("quotations");

  const h = new Date().getHours();
  const greeting = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  const firstName = session?.name?.split(/\s+/)[0];

  const kpis: Kpi[] = data ? [
    canBook && { key: "bookings", label: "Bookings today", value: capped(data.bookings_today.length, LIMITS.bookings), sub: `${data.bookings_today.filter((b) => b.status === "pending" || b.status === "confirmed").length} still expected`, href: "/bookings", icon: CalendarCheck, tone: "bg-blue-50 text-blue-700" },
    canJobs && { key: "jobs", label: "Vehicles in shop", value: capped(data.active_jobs.length, LIMITS.jobs), sub: `${data.active_jobs.filter((j) => j.status === "waiting_parts").length} waiting for parts`, href: "/jobs", icon: Wrench, tone: "bg-amber-50 text-amber-700" },
    canQuotes && { key: "quotes", label: "Open quotes", value: capped(data.pending_quotations.length, LIMITS.quotes), sub: "Draft, sent or viewed", href: "/quotations", icon: FileText, tone: "bg-violet-50 text-violet-700" },
    canInv && { key: "unpaid", label: "Outstanding", value: money(data.kpis.unpaid_invoices_total, data.currency, true), sub: `${data.kpis.unpaid_invoices_count} unpaid invoice${data.kpis.unpaid_invoices_count === 1 ? "" : "s"}`, href: "/invoices", icon: ReceiptText, tone: "bg-red-50 text-red-700" },
  ].filter(Boolean) as Kpi[] : [];

  const quick = [
    canBook && { label: "Bookings", href: "/bookings", icon: CalendarCheck },
    canJobs && { label: "Job board", href: "/jobs", icon: Wrench },
    can("customers") && { label: "Customers", href: "/customers", icon: Users },
    canQuotes && { label: "Quotations", href: "/quotations", icon: FileText },
    canInv && { label: "Invoices", href: "/invoices", icon: ReceiptText },
  ].filter(Boolean) as { label: string; href: string; icon: React.ElementType }[];

  return (
    <>
      <div className="space-y-5">
        {/* Header */}
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              {new Date().toLocaleDateString("en-AE", { weekday: "long", day: "numeric", month: "long" })}
            </p>
            <h1 className="page-title mt-1 truncate" data-testid="text-dashboard-title">{greeting}{firstName ? `, ${firstName}` : ""}</h1>
            <p className="text-sm text-muted-foreground mt-0.5">{shopName ? `${shopName} · ` : ""}Your workshop at a glance. See priorities, arrivals and work in progress.</p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-muted-foreground hidden sm:inline" data-testid="status-refresh">
              {isFetching && data ? "Refreshing..." : dataUpdatedAt ? `Updated ${new Date(dataUpdatedAt).toLocaleTimeString("en-AE", { hour: "2-digit", minute: "2-digit" })}` : ""}
            </span>
            <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching} data-testid="button-refresh" className="gap-1.5">
              <RefreshCw className={cn("w-3.5 h-3.5", isFetching && "animate-spin")} />Refresh
            </Button>
            {canBook && (
              <Button size="sm" className="gap-1.5" onClick={() => setDrawerOpen(true)} data-testid="button-new-booking">
                <Plus className="w-4 h-4" />New booking
              </Button>
            )}
          </div>
        </div>

        {/* Quick nav */}
        {quick.length > 0 && (
          <nav className="flex gap-2 overflow-x-auto -mx-1 px-1 pb-1 [scrollbar-width:none]" aria-label="Quick navigation">
            {quick.map((q) => (
              <Link key={q.href} href={q.href} data-testid={`link-quick-${q.label.toLowerCase().replace(/\s+/g, "-")}`}
                className="shrink-0 inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium text-foreground hover:border-primary/40 hover:text-primary transition-colors">
                <q.icon className="w-3.5 h-3.5" />{q.label}
              </Link>
            ))}
          </nav>
        )}

        {error && !data && (
          <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-center" data-testid="status-dashboard-error">
            <AlertCircle className="w-6 h-6 text-destructive mx-auto" />
            <p className="mt-2 text-sm font-semibold text-foreground">The dashboard could not load</p>
            <p className="text-xs text-muted-foreground mt-1">No figures are shown until fresh data arrives.</p>
            <Button size="sm" variant="outline" className="mt-3" onClick={() => refetch()} data-testid="button-retry">Try again</Button>
          </div>
        )}
        {error && data && (
          <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <AlertCircle className="w-4 h-4" />Latest refresh failed. Showing data from {new Date(dataUpdatedAt).toLocaleTimeString("en-AE", { hour: "2-digit", minute: "2-digit" })}.
            <button className="underline font-semibold ml-auto" onClick={() => refetch()} data-testid="button-retry-inline">Retry</button>
          </div>
        )}

        {isLoading && (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[104px] rounded-xl" />)}
            </div>
            <div className="grid gap-4 lg:grid-cols-3">
              <div className="lg:col-span-2 rounded-xl border border-border bg-card pt-4"><RowsSkeleton rows={6} /></div>
              <div className="rounded-xl border border-border bg-card pt-4"><RowsSkeleton rows={5} /></div>
            </div>
          </>
        )}

        {data && (
          <>
            {kpis.length > 0 && (
              <div className={cn("grid grid-cols-2 gap-3", kpis.length >= 4 ? "lg:grid-cols-4" : kpis.length === 3 ? "lg:grid-cols-3" : "")}>
                {kpis.map((k) => <KpiTile key={k.key} kpi={k} />)}
              </div>
            )}

            <div className="grid gap-4 lg:grid-cols-3 items-start">
              <div className="lg:col-span-2 space-y-4 min-w-0">
                <AttentionQueue data={data} can={canFn} />
                {canJobs && <ShopFloor jobs={data.active_jobs} />}
              </div>
              <div className="space-y-4 min-w-0">
                {canBook && <TodayBookings bookings={data.bookings_today} canCreate={canBook} onNew={() => setDrawerOpen(true)} />}
                <TechLoad data={data} canTeam={can("team")} />
              </div>
            </div>

            <div className="grid gap-4 lg:grid-cols-3 items-start">
              <div className="lg:col-span-2 min-w-0">
                <MoneyPanel data={data} canQuotes={canQuotes} canInvoices={canInv} />
                {!canQuotes && !canInv && (
                  <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                    <Car className="w-5 h-5 mx-auto mb-2" />Financial panels are available to roles with quotation or invoice access.
                  </div>
                )}
              </div>
              <ActivityFeed data={data} />
            </div>
          </>
        )}
      </div>
      <BookingDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
    </>
  );
}
