import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, BarChart, Bar, Cell, PieChart, Pie, Legend,
} from "recharts";
import {
  Globe, Monitor, Smartphone, Users, Eye, MousePointerClick,
  Clock, ArrowUpRight, ArrowDownRight, Minus, ExternalLink,
  Zap, Map, Layout, Tag, Tablet,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";

// ─── Types ────────────────────────────────────────────────────────────────────
interface Summary {
  configured: boolean;
  period: number;
  pageviews: number;
  visitors: number;
  sessions: number;
  active24h: number;
  newUsers: number;
  returningUsers: number;
  avgSessionSecs: number;
  prev: { pageviews: number; visitors: number; sessions: number };
}
interface TrendItem  { date: string; pageviews: number; visitors: number }
interface GeoData    { configured: boolean; countries: { country: string; pageviews: number; visitors: number }[]; cities: { city: string; country: string; pageviews: number; visitors: number }[] }
interface TechData   { configured: boolean; devices: { device: string; pageviews: number; visitors: number }[]; browsers: { browser: string; pageviews: number; visitors: number }[]; os: { os: string; pageviews: number; visitors: number }[] }
interface SourceItem { source: string; pageviews: number; visitors: number }
interface PageItem   { path: string; pageviews: number; visitors: number; sessions: number }
interface EventItem  { event: string; total: number; uniqueUsers: number }

const CHART_COLORS = ["#6366f1", "#22d3ee", "#f59e0b", "#10b981", "#f43f5e", "#a78bfa", "#fb923c"];

const PERIOD_OPTIONS = [
  { label: "7 days", value: 7 },
  { label: "30 days", value: 30 },
  { label: "90 days", value: 90 },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────
function fmt(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000)    return `${(n / 1_000).toFixed(1)}k`;
  if (n >= 1_000)     return n.toLocaleString();
  return String(n);
}

function fmtDuration(secs: number): string {
  if (!secs) return "—";
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function fmtDate(dateStr: string): string {
  const d = new Date(dateStr);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

function pctChange(curr: number, prev: number): { pct: string; up: boolean; neutral: boolean } {
  if (!prev) return { pct: "—", up: false, neutral: true };
  const delta = ((curr - prev) / prev) * 100;
  return { pct: `${Math.abs(delta).toFixed(1)}%`, up: delta >= 0, neutral: Math.abs(delta) < 0.1 };
}

function maxOf(arr: { visitors: number }[]): number {
  return Math.max(...arr.map(r => r.visitors), 1);
}

// ─── Skeleton ─────────────────────────────────────────────────────────────────
function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse bg-muted rounded", className)} />;
}

// ─── KPI Card ─────────────────────────────────────────────────────────────────
function KpiCard({
  label, value, sub, change, icon: Icon, loading,
}: {
  label: string; value: string; sub?: string;
  change?: { pct: string; up: boolean; neutral: boolean };
  icon: React.ElementType; loading?: boolean;
}) {
  return (
    <div className="bg-card border border-border rounded-lg p-5 flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{label}</p>
        <Icon className="w-4 h-4 text-muted-foreground" />
      </div>
      {loading ? (
        <>
          <Skeleton className="h-8 w-24" />
          <Skeleton className="h-3.5 w-16" />
        </>
      ) : (
        <>
          <p className="text-3xl font-semibold text-foreground tabular-nums">{value}</p>
          <div className="flex items-center gap-2 min-h-[18px]">
            {change && !change.neutral && (
              <span className={cn("flex items-center gap-0.5 text-xs font-medium",
                change.up ? "text-emerald-600" : "text-red-500")}>
                {change.up ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
                {change.pct}
              </span>
            )}
            {change?.neutral && <Minus className="w-3 h-3 text-muted-foreground" />}
            {sub && <span className="text-xs text-muted-foreground">{sub}</span>}
          </div>
        </>
      )}
    </div>
  );
}

// ─── Horizontal bar breakdown row ─────────────────────────────────────────────
function BreakdownRow({ label, value, pct, color }: { label: string; value: number; pct: number; color: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className="text-sm text-foreground w-28 truncate shrink-0">{label || "Unknown"}</span>
      <div className="flex-1 bg-muted rounded-full h-1.5 overflow-hidden">
        <div className="h-full rounded-full transition-all" style={{ width: `${Math.max(pct, 1)}%`, backgroundColor: color }} />
      </div>
      <span className="text-xs tabular-nums text-muted-foreground w-8 text-right">{fmt(value)}</span>
    </div>
  );
}

// ─── Section wrapper ──────────────────────────────────────────────────────────
function Section({ title, icon: Icon, children }: { title: string; icon: React.ElementType; children: React.ReactNode }) {
  return (
    <div className="bg-card border border-border rounded-lg p-5 space-y-4">
      <div className="flex items-center gap-2">
        <Icon className="w-4 h-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      </div>
      {children}
    </div>
  );
}

// ─── Not-configured banner ─────────────────────────────────────────────────────
function SetupBanner() {
  return (
    <div className="bg-amber-50 border border-amber-200 rounded-lg p-5 space-y-3">
      <div className="flex items-start gap-3">
        <Zap className="w-5 h-5 text-amber-600 mt-0.5 shrink-0" />
        <div>
          <p className="text-sm font-semibold text-amber-900">PostHog not connected</p>
          <p className="text-sm text-amber-700 mt-0.5">
            Set the following environment variables in Replit Secrets to activate live analytics.
          </p>
        </div>
      </div>
      <ol className="ml-8 space-y-1 text-sm text-amber-800 list-decimal">
        <li><strong>POSTHOG_PERSONAL_API_KEY</strong> — your personal PostHog API key (Settings → Personal API keys)</li>
        <li><strong>POSTHOG_PROJECT_ID</strong> — your PostHog project ID (visible in the URL: app.posthog.com/project/<strong>12345</strong>)</li>
        <li><strong>VITE_POSTHOG_KEY</strong> — your project API key (Settings → Project → Project API key) — added to the web app for tracking</li>
      </ol>
      <a
        href="https://app.posthog.com"
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-amber-700 hover:underline"
      >
        Open PostHog <ExternalLink className="w-3 h-3" />
      </a>
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────
export default function TrafficAnalyticsPage() {
  const [days, setDays] = useState(7);

  const fetchAdmin = (path: string) =>
    fetch(`/api/admin/analytics/${path}?days=${days}`, { credentials: "include" }).then(r =>
      r.ok ? r.json() : Promise.reject(r),
    );

  const { data: summary, isLoading: loadingSummary } = useQuery<Summary>({
    queryKey: ["analytics-summary", days],
    queryFn: () => fetchAdmin("summary"),
    staleTime: 60_000,
  });
  const { data: trendRaw, isLoading: loadingTrend } = useQuery<{ configured: boolean; data: TrendItem[] }>({
    queryKey: ["analytics-trend", days],
    queryFn: () => fetchAdmin("trend"),
    staleTime: 60_000,
  });
  const { data: geo, isLoading: loadingGeo } = useQuery<GeoData>({
    queryKey: ["analytics-geo", days],
    queryFn: () => fetchAdmin("geo"),
    staleTime: 60_000,
  });
  const { data: tech, isLoading: loadingTech } = useQuery<TechData>({
    queryKey: ["analytics-tech", days],
    queryFn: () => fetchAdmin("tech"),
    staleTime: 60_000,
  });
  const { data: sourcesRaw, isLoading: loadingSources } = useQuery<{ configured: boolean; data: SourceItem[] }>({
    queryKey: ["analytics-sources", days],
    queryFn: () => fetchAdmin("sources"),
    staleTime: 60_000,
  });
  const { data: pagesRaw, isLoading: loadingPages } = useQuery<{ configured: boolean; data: PageItem[] }>({
    queryKey: ["analytics-pages", days],
    queryFn: () => fetchAdmin("pages"),
    staleTime: 60_000,
  });
  const { data: eventsRaw, isLoading: loadingEvents } = useQuery<{ configured: boolean; data: EventItem[] }>({
    queryKey: ["analytics-events", days],
    queryFn: () => fetchAdmin("events"),
    staleTime: 60_000,
  });

  const notConfigured = summary && !summary.configured;
  const trend = trendRaw?.data ?? [];
  const sources = sourcesRaw?.data ?? [];
  const pages = pagesRaw?.data ?? [];
  const events = eventsRaw?.data ?? [];

  // KPI delta
  const pvDelta  = summary ? pctChange(summary.pageviews, summary.prev.pageviews) : undefined;
  const visDelta = summary ? pctChange(summary.visitors, summary.prev.visitors)   : undefined;
  const sessDelta= summary ? pctChange(summary.sessions, summary.prev.sessions)   : undefined;
  const totalNvR = (summary?.newUsers ?? 0) + (summary?.returningUsers ?? 0);

  // Device icon helper
  const deviceIcon = (d: string) => {
    const lower = d.toLowerCase();
    if (lower.includes("mobile") || lower.includes("phone")) return <Smartphone className="w-3.5 h-3.5" />;
    if (lower.includes("tablet")) return <Tablet className="w-3.5 h-3.5" />;
    return <Monitor className="w-3.5 h-3.5" />;
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="page-title">Website Traffic</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Visitor analytics powered by PostHog</p>
        </div>
        <div className="flex items-center gap-1 bg-muted rounded-lg p-1">
          {PERIOD_OPTIONS.map(opt => (
            <button
              key={opt.value}
              onClick={() => setDays(opt.value)}
              className={cn(
                "px-3 py-1.5 rounded-md text-sm font-medium transition-colors",
                days === opt.value
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Setup banner */}
      {notConfigured && <SetupBanner />}

      {/* ── KPI Row ── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
        <KpiCard
          label="Visitors"
          value={fmt(summary?.visitors ?? 0)}
          change={visDelta}
          sub={`vs prev ${days}d`}
          icon={Users}
          loading={loadingSummary}
        />
        <KpiCard
          label="Pageviews"
          value={fmt(summary?.pageviews ?? 0)}
          change={pvDelta}
          sub={`vs prev ${days}d`}
          icon={Eye}
          loading={loadingSummary}
        />
        <KpiCard
          label="Sessions"
          value={fmt(summary?.sessions ?? 0)}
          change={sessDelta}
          sub={`vs prev ${days}d`}
          icon={MousePointerClick}
          loading={loadingSummary}
        />
        <KpiCard
          label="Active (24h)"
          value={fmt(summary?.active24h ?? 0)}
          sub="unique users"
          icon={Zap}
          loading={loadingSummary}
        />
        <KpiCard
          label="Avg Session"
          value={fmtDuration(summary?.avgSessionSecs ?? 0)}
          sub="engagement time"
          icon={Clock}
          loading={loadingSummary}
        />
        <KpiCard
          label="New Users"
          value={fmt(summary?.newUsers ?? 0)}
          sub={totalNvR > 0 ? `${Math.round((summary!.newUsers / totalNvR) * 100)}% of visitors` : undefined}
          icon={Users}
          loading={loadingSummary}
        />
      </div>

      {/* ── Trend Chart ── */}
      <div className="bg-card border border-border rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-foreground">Visitors &amp; Pageviews Over Time</h3>
          <div className="flex items-center gap-4 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5"><span className="w-3 h-0.5 rounded bg-indigo-500 inline-block" />Visitors</span>
            <span className="flex items-center gap-1.5"><span className="w-3 h-0.5 rounded bg-cyan-400 inline-block" />Pageviews</span>
          </div>
        </div>
        {loadingTrend ? (
          <Skeleton className="h-52 w-full" />
        ) : trend.length === 0 ? (
          <div className="h-52 flex items-center justify-center text-sm text-muted-foreground">
            No data for this period
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={208}>
            <AreaChart data={trend} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
              <defs>
                <linearGradient id="gradVisitors" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%"  stopColor="#6366f1" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#6366f1" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="gradPageviews" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%"  stopColor="#22d3ee" stopOpacity={0.2} />
                  <stop offset="95%" stopColor="#22d3ee" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
              <XAxis
                dataKey="date"
                tickFormatter={fmtDate}
                tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                axisLine={false}
                tickLine={false}
                interval="preserveStartEnd"
              />
              <YAxis
                tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                axisLine={false}
                tickLine={false}
                tickFormatter={fmt}
              />
              <Tooltip
                contentStyle={{
                  background: "hsl(var(--card))",
                  border: "1px solid hsl(var(--border))",
                  borderRadius: 8,
                  fontSize: 12,
                }}
                labelFormatter={(v) => fmtDate(String(v))}
              />
              <Area type="monotone" dataKey="visitors"  stroke="#6366f1" fill="url(#gradVisitors)"  strokeWidth={2} dot={false} name="Visitors" />
              <Area type="monotone" dataKey="pageviews" stroke="#22d3ee" fill="url(#gradPageviews)" strokeWidth={2} dot={false} name="Pageviews" />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* ── New vs Returning + Sources ── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">

        {/* New vs Returning */}
        <Section title="New vs Returning Users" icon={Users}>
          {loadingSummary ? (
            <div className="space-y-2">{[...Array(2)].map((_, i) => <Skeleton key={i} className="h-5 w-full" />)}</div>
          ) : (
            <>
              <div className="space-y-3">
                {[
                  { label: "New", value: summary?.newUsers ?? 0, color: "#6366f1" },
                  { label: "Returning", value: summary?.returningUsers ?? 0, color: "#22d3ee" },
                ].map(row => (
                  <BreakdownRow
                    key={row.label}
                    label={row.label}
                    value={row.value}
                    pct={totalNvR > 0 ? (row.value / totalNvR) * 100 : 0}
                    color={row.color}
                  />
                ))}
              </div>
              {totalNvR > 0 && (
                <div className="flex items-center gap-2 pt-2 border-t border-border">
                  <ResponsiveContainer width={72} height={72}>
                    <PieChart>
                      <Pie
                        data={[
                          { name: "New",       value: summary!.newUsers },
                          { name: "Returning", value: summary!.returningUsers },
                        ]}
                        cx="50%" cy="50%" innerRadius={22} outerRadius={34}
                        dataKey="value" strokeWidth={0}
                      >
                        <Cell fill="#6366f1" />
                        <Cell fill="#22d3ee" />
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="space-y-1 text-xs text-muted-foreground">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-indigo-500 inline-block" />
                      New — {totalNvR > 0 ? Math.round((summary!.newUsers / totalNvR) * 100) : 0}%
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 inline-block" />
                      Returning — {totalNvR > 0 ? Math.round((summary!.returningUsers / totalNvR) * 100) : 0}%
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </Section>

        {/* Traffic Sources */}
        <Section title="Traffic Sources" icon={Globe}>
          {loadingSources ? (
            <div className="space-y-2">{[...Array(5)].map((_, i) => <Skeleton key={i} className="h-5 w-full" />)}</div>
          ) : sources.length === 0 ? (
            <p className="text-sm text-muted-foreground">No data</p>
          ) : (
            <div className="space-y-3">
              {sources.slice(0, 8).map((row, i) => (
                <BreakdownRow
                  key={row.source}
                  label={row.source}
                  value={row.visitors}
                  pct={(row.visitors / sources[0].visitors) * 100}
                  color={CHART_COLORS[i % CHART_COLORS.length]}
                />
              ))}
            </div>
          )}
        </Section>
      </div>

      {/* ── Top Pages ── */}
      <Section title="Top Pages" icon={Layout}>
        {loadingPages ? (
          <Skeleton className="h-48 w-full" />
        ) : pages.length === 0 ? (
          <p className="text-sm text-muted-foreground">No data</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs font-semibold text-muted-foreground uppercase tracking-wider border-b border-border">
                  <th className="pb-2 text-left">Page</th>
                  <th className="pb-2 text-right">Pageviews</th>
                  <th className="pb-2 text-right">Visitors</th>
                  <th className="pb-2 text-right">Sessions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pages.map(row => (
                  <tr key={row.path} className="hover:bg-muted/40 transition-colors">
                    <td className="py-2.5 pr-4 font-mono text-xs text-foreground max-w-[280px] truncate">{row.path}</td>
                    <td className="py-2.5 text-right tabular-nums text-muted-foreground">{fmt(row.pageviews)}</td>
                    <td className="py-2.5 text-right tabular-nums text-foreground font-medium">{fmt(row.visitors)}</td>
                    <td className="py-2.5 text-right tabular-nums text-muted-foreground">{fmt(row.sessions)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {/* ── Geo ── */}
      <div className="bg-card border border-border rounded-lg p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Map className="w-4 h-4 text-muted-foreground" />
          <h3 className="text-sm font-semibold text-foreground">Geography</h3>
        </div>
        {loadingGeo ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <Tabs defaultValue="countries">
            <TabsList className="mb-4">
              <TabsTrigger value="countries">Countries</TabsTrigger>
              <TabsTrigger value="cities">Cities</TabsTrigger>
            </TabsList>
            <TabsContent value="countries">
              {(geo?.countries ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">No geo data (PostHog GeoIP may not be enabled)</p>
              ) : (
                <div className="space-y-3">
                  {geo!.countries.slice(0, 15).map((row, i) => (
                    <BreakdownRow
                      key={row.country}
                      label={row.country}
                      value={row.visitors}
                      pct={(row.visitors / maxOf(geo!.countries)) * 100}
                      color={CHART_COLORS[i % CHART_COLORS.length]}
                    />
                  ))}
                </div>
              )}
            </TabsContent>
            <TabsContent value="cities">
              {(geo?.cities ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">No city data</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-xs font-semibold text-muted-foreground uppercase tracking-wider border-b border-border">
                        <th className="pb-2 text-left">City</th>
                        <th className="pb-2 text-left">Country</th>
                        <th className="pb-2 text-right">Visitors</th>
                        <th className="pb-2 text-right">Views</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {geo!.cities.slice(0, 15).map(row => (
                        <tr key={`${row.city}-${row.country}`} className="hover:bg-muted/40 transition-colors">
                          <td className="py-2.5 pr-4 font-medium text-foreground">{row.city}</td>
                          <td className="py-2.5 pr-4 text-muted-foreground">{row.country}</td>
                          <td className="py-2.5 text-right tabular-nums font-medium text-foreground">{fmt(row.visitors)}</td>
                          <td className="py-2.5 text-right tabular-nums text-muted-foreground">{fmt(row.pageviews)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </TabsContent>
          </Tabs>
        )}
      </div>

      {/* ── Tech ── */}
      <div className="bg-card border border-border rounded-lg p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Monitor className="w-4 h-4 text-muted-foreground" />
          <h3 className="text-sm font-semibold text-foreground">Devices &amp; Technology</h3>
        </div>
        {loadingTech ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <Tabs defaultValue="device">
            <TabsList className="mb-4">
              <TabsTrigger value="device">Device</TabsTrigger>
              <TabsTrigger value="browser">Browser</TabsTrigger>
              <TabsTrigger value="os">Operating System</TabsTrigger>
            </TabsList>
            <TabsContent value="device">
              <div className="space-y-3">
                {(tech?.devices ?? []).map((row, i) => (
                  <div key={row.device} className="flex items-center gap-3">
                    <span className="text-muted-foreground">{deviceIcon(row.device)}</span>
                    <span className="text-sm text-foreground w-24 truncate shrink-0">{row.device}</span>
                    <div className="flex-1 bg-muted rounded-full h-1.5 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${Math.max((row.visitors / maxOf(tech!.devices)) * 100, 1)}%`,
                          backgroundColor: CHART_COLORS[i % CHART_COLORS.length],
                        }}
                      />
                    </div>
                    <span className="text-xs tabular-nums text-muted-foreground w-8 text-right">{fmt(row.visitors)}</span>
                  </div>
                ))}
                {(tech?.devices ?? []).length === 0 && <p className="text-sm text-muted-foreground">No data</p>}
              </div>
            </TabsContent>
            <TabsContent value="browser">
              <div className="space-y-3">
                {(tech?.browsers ?? []).map((row, i) => (
                  <BreakdownRow
                    key={row.browser}
                    label={row.browser}
                    value={row.visitors}
                    pct={(row.visitors / maxOf(tech!.browsers)) * 100}
                    color={CHART_COLORS[i % CHART_COLORS.length]}
                  />
                ))}
                {(tech?.browsers ?? []).length === 0 && <p className="text-sm text-muted-foreground">No data</p>}
              </div>
            </TabsContent>
            <TabsContent value="os">
              <div className="space-y-3">
                {(tech?.os ?? []).map((row, i) => (
                  <BreakdownRow
                    key={row.os}
                    label={row.os}
                    value={row.visitors}
                    pct={(row.visitors / maxOf(tech!.os)) * 100}
                    color={CHART_COLORS[i % CHART_COLORS.length]}
                  />
                ))}
                {(tech?.os ?? []).length === 0 && <p className="text-sm text-muted-foreground">No data</p>}
              </div>
            </TabsContent>
          </Tabs>
        )}
      </div>

      {/* ── Custom Events & Conversions ── */}
      <Section title="Custom Events &amp; Conversions" icon={Tag}>
        {loadingEvents ? (
          <Skeleton className="h-48 w-full" />
        ) : events.length === 0 ? (
          <div className="text-center py-10 space-y-2">
            <Tag className="w-8 h-8 text-muted-foreground/40 mx-auto" />
            <p className="text-sm text-muted-foreground">No custom events tracked yet</p>
            <p className="text-xs text-muted-foreground max-w-xs mx-auto">
              Call <code className="bg-muted px-1 py-0.5 rounded text-xs">posthog.capture("event_name", {"{ }"})</code> in your app to track conversions and user actions.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs font-semibold text-muted-foreground uppercase tracking-wider border-b border-border">
                  <th className="pb-2 text-left">Event</th>
                  <th className="pb-2 text-right">Total</th>
                  <th className="pb-2 text-right">Unique Users</th>
                  <th className="pb-2 text-right">Conversion</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {events.map(row => (
                  <tr key={row.event} className="hover:bg-muted/40 transition-colors">
                    <td className="py-2.5 pr-4">
                      <span className="font-mono text-xs bg-muted px-2 py-0.5 rounded text-foreground">
                        {row.event}
                      </span>
                    </td>
                    <td className="py-2.5 text-right tabular-nums font-medium text-foreground">{fmt(row.total)}</td>
                    <td className="py-2.5 text-right tabular-nums text-muted-foreground">{fmt(row.uniqueUsers)}</td>
                    <td className="py-2.5 text-right">
                      {summary?.visitors ? (
                        <Badge variant="secondary" className="tabular-nums text-xs">
                          {((row.uniqueUsers / summary.visitors) * 100).toFixed(1)}%
                        </Badge>
                      ) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}
