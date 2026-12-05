import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { formatDistanceToNowStrict, parseISO, isValid } from "date-fns";
import {
  Star, Info, RefreshCw, AlertTriangle, ChevronLeft, ChevronRight,
  Wrench, Zap, X, MessageSquareQuote, ShieldAlert, ArrowUpRight,
} from "lucide-react";
import {
  useGetCustomerSatisfaction,
  getGetCustomerSatisfactionQueryKey,
  type GetCustomerSatisfactionParams,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { getTenantSlug } from "@/lib/tenant";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function validDate(v: string) {
  return DATE_RE.test(v) && isValid(parseISO(v));
}

function Stars({ value, size = 14 }: { value: number; size?: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${value} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => {
        const fill = Math.max(0, Math.min(1, value - (n - 1)));
        return (
          <span key={n} className="relative inline-block" style={{ width: size, height: size }}>
            <Star className="absolute inset-0 text-muted-foreground/25" style={{ width: size, height: size }} strokeWidth={1.5} />
            <span className="absolute inset-0 overflow-hidden" style={{ width: `${fill * 100}%` }}>
              <Star className="text-amber-500 fill-amber-400" style={{ width: size, height: size }} strokeWidth={1.5} />
            </span>
          </span>
        );
      })}
    </span>
  );
}

export default function CustomerSatisfactionPage() {
  const { isManager, user } = useAuth();
  const tenant = getTenantSlug();

  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const prev = document.title;
    document.title = "Customer satisfaction · CEEDA";
    return () => { document.title = prev; };
  }, []);

  const fromOk = from === "" || validDate(from);
  const toOk = to === "" || validDate(to);
  const reversed = fromOk && toOk && from !== "" && to !== "" && from > to;
  const filterError = !fromOk || !toOk
    ? "Enter dates as YYYY-MM-DD."
    : reversed
      ? "The start date is after the end date. Adjust the range to see responses."
      : null;

  const params = useMemo<GetCustomerSatisfactionParams>(() => {
    const p: GetCustomerSatisfactionParams = { page };
    if (from && fromOk && !reversed) p.from = from;
    if (to && toOk && !reversed) p.to = to;
    return p;
  }, [from, to, page, fromOk, toOk, reversed]);

  const query = useGetCustomerSatisfaction(params, {
    query: {
      queryKey: [...getGetCustomerSatisfactionQueryKey(params), user?.tenantId, user?.userId],
      enabled: isManager && !filterError,
      staleTime: 30_000,
      refetchOnWindowFocus: true,
    },
  });
  const { data, isLoading, isError, refetch, isFetching, dataUpdatedAt } = query;

  const hasFilters = from !== "" || to !== "";
  const totalPages = data ? Math.max(1, Math.ceil(data.responseCount / data.pageSize)) : 1;

  useEffect(() => {
    if (data && page > totalPages) setPage(totalPages);
  }, [data, page, totalPages]);

  function clearFilters() { setFrom(""); setTo(""); setPage(1); }

  if (!isManager) {
    return (
      <div className="max-w-md mx-auto mt-24 text-center" data-testid="state-forbidden">
        <ShieldAlert className="w-8 h-8 mx-auto text-muted-foreground" />
        <h1 className="mt-4 text-lg font-semibold">Owners and admins only</h1>
        <p className="mt-1 text-sm text-muted-foreground">Customer satisfaction is visible to workshop owners and admins.</p>
      </div>
    );
  }

  const jobHref = (r: { jobId: string; jobType: string }) =>
    `${r.jobType === "express_job" ? "/express-jobs" : "/jobs"}/${encodeURIComponent(r.jobId)}?tenant=${encodeURIComponent(tenant)}`;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="page-title">Customer satisfaction</h1>
          <p className="text-sm text-muted-foreground mt-1">How customers rated their overall experience after collecting their vehicle.</p>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {dataUpdatedAt > 0 && !isFetching && (
            <span data-testid="text-updated">Updated {formatDistanceToNowStrict(dataUpdatedAt)} ago</span>
          )}
          {isFetching && !isLoading && <span>Refreshing…</span>}
          <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={() => refetch()} disabled={isFetching || !!filterError} data-testid="button-refresh">
            <RefreshCw className={cn("w-3.5 h-3.5", isFetching && "animate-spin")} />Refresh
          </Button>
        </div>
      </div>

      {/* Scope note */}
      <div className="flex gap-3 rounded-lg border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-foreground/80" data-testid="text-scope-note">
        <Info className="w-4 h-4 mt-0.5 shrink-0 text-[#161aff]" />
        <p>
          These are <span className="font-medium text-foreground">post-delivery overall experience ratings</span> sent by customers after handover.
          Ratings captured on signed handover documents are recorded separately and are not included or combined here.
        </p>
      </div>

      {/* Summary + filters */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="rounded-xl border bg-background p-5 flex flex-wrap items-center gap-x-10 gap-y-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Average rating</p>
            {isLoading || (!data && !isError && !filterError) ? (
              <Skeleton className="h-10 w-28 mt-2" />
            ) : (
              <div className="mt-1 flex items-baseline gap-3">
                <span className="text-4xl font-semibold tabular-nums tracking-tight" data-testid="text-average-rating">
                  {data?.averageRating != null && !filterError ? data.averageRating.toFixed(1) : "—"}
                </span>
                <span className="text-sm text-muted-foreground">/ 5</span>
                {data?.averageRating != null && !filterError && <Stars value={data.averageRating} size={16} />}
              </div>
            )}
          </div>
          <div className="border-l pl-10 max-sm:border-l-0 max-sm:pl-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Responses</p>
            {isLoading || (!data && !isError && !filterError) ? (
              <Skeleton className="h-10 w-16 mt-2" />
            ) : (
              <p className="mt-1 text-4xl font-semibold tabular-nums tracking-tight" data-testid="text-response-count">
                {data && !filterError ? data.responseCount.toLocaleString() : "—"}
              </p>
            )}
          </div>
          <p className="basis-full text-xs text-muted-foreground">
            {hasFilters && !filterError ? "Across every response in the selected date range, not just this page." : "Across all responses received, not just this page."}
          </p>
        </div>

        <div className="rounded-xl border bg-background p-5">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Submitted between (UTC)</p>
            {hasFilters && (
              <button onClick={clearFilters} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" data-testid="button-clear-filters">
                <X className="w-3 h-3" />Clear
              </button>
            )}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="cs-from" className="text-xs">From</Label>
              <Input id="cs-from" type="date" value={from} max={to || undefined} aria-invalid={!fromOk || reversed}
                onChange={(e) => { setFrom(e.target.value); setPage(1); }} data-testid="input-from" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cs-to" className="text-xs">To</Label>
              <Input id="cs-to" type="date" value={to} min={from || undefined} aria-invalid={!toOk || reversed}
                onChange={(e) => { setTo(e.target.value); setPage(1); }} data-testid="input-to" />
            </div>
          </div>
          {filterError ? (
            <p className="mt-2 text-xs text-destructive flex items-center gap-1.5" data-testid="text-filter-error">
              <AlertTriangle className="w-3.5 h-3.5" />{filterError}
            </p>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">Both dates are inclusive.</p>
          )}
        </div>
      </div>

      {/* Responses */}
      <div className="rounded-xl border bg-background overflow-hidden">
        {filterError ? (
          <div className="py-16 text-center text-sm text-muted-foreground">Fix the date range to load responses.</div>
        ) : isError && !data ? (
          <div className="py-16 text-center" data-testid="state-error">
            <AlertTriangle className="w-6 h-6 mx-auto text-destructive" />
            <p className="mt-3 font-medium">Couldn't load customer feedback</p>
            <p className="text-sm text-muted-foreground mt-1">Check your connection and try again.</p>
            <Button size="sm" variant="outline" className="mt-4 gap-1.5" onClick={() => refetch()} data-testid="button-retry">
              <RefreshCw className="w-3.5 h-3.5" />Retry
            </Button>
          </div>
        ) : isLoading || !data ? (
          <div className="divide-y">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="px-5 py-4 flex gap-4">
                <Skeleton className="h-4 w-24" /><Skeleton className="h-4 flex-1" /><Skeleton className="h-4 w-20" />
              </div>
            ))}
          </div>
        ) : data.responses.length === 0 ? (
          <div className="py-16 px-6 text-center" data-testid="state-empty">
            <div className="w-11 h-11 mx-auto rounded-full bg-muted flex items-center justify-center">
              <MessageSquareQuote className="w-5 h-5 text-muted-foreground" />
            </div>
            <p className="mt-3 font-medium">{hasFilters ? "No responses in this date range" : "No feedback yet"}</p>
            <p className="text-sm text-muted-foreground mt-1 max-w-sm mx-auto">
              {hasFilters
                ? "Try widening the range or clearing the filters."
                : "Ratings appear here once customers respond to the feedback request sent after delivery."}
            </p>
            {hasFilters && <Button size="sm" variant="outline" className="mt-4" onClick={clearFilters}>Clear filters</Button>}
          </div>
        ) : (
          <>
            {isError && (
              <div className="px-5 py-2 text-xs bg-destructive/5 text-destructive flex items-center justify-between">
                <span>Couldn't refresh. Showing the last loaded results.</span>
                <button className="underline" onClick={() => refetch()}>Retry</button>
              </div>
            )}
            <ul className={cn("divide-y transition-opacity", isFetching && "opacity-60")}>
              {data.responses.map((r) => {
                const express = r.jobType === "express_job";
                const Icon = express ? Zap : Wrench;
                const d = parseISO(r.submittedAt);
                return (
                  <li key={`${r.jobId}-${r.submittedAt}`} data-testid={`row-response-${r.jobId}`}>
                    <Link href={jobHref(r)} className="group grid gap-x-5 gap-y-2 px-5 py-4 hover:bg-muted/40 transition-colors sm:grid-cols-[150px_110px_minmax(0,1fr)_130px] items-start">
                      <span className="flex items-center gap-2 min-w-0">
                        <span className={cn("w-6 h-6 rounded-md flex items-center justify-center shrink-0",
                          express ? "bg-[#fff3eb] text-[#b34000]" : "bg-[#f2f3ff] text-[#161aff]")}>
                          <Icon className="w-3.5 h-3.5" />
                        </span>
                        <span className="min-w-0">
                          <span className="block font-consolas text-sm font-semibold truncate">{r.jobRef}</span>
                          <span className="block text-[11px] text-muted-foreground">{express ? "Express" : "Job Card"}</span>
                        </span>
                      </span>
                      <span className="flex items-center gap-2 pt-0.5">
                        <Stars value={r.rating} />
                        <span className="text-xs tabular-nums text-muted-foreground">{r.rating}</span>
                      </span>
                      <span className={cn("text-sm leading-relaxed whitespace-pre-line break-words", !r.feedback.trim() && "text-muted-foreground italic")}>
                        {r.feedback.trim() || "No written comment"}
                      </span>
                      <span className="flex items-center justify-between sm:justify-end gap-2 text-xs text-muted-foreground tabular-nums pt-0.5">
                        <span title={isValid(d) ? d.toISOString() : r.submittedAt}>{isValid(d) ? `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC` : r.submittedAt}</span>
                        <ArrowUpRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 transition-opacity" />
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
            {totalPages > 1 && (
              <div className="flex items-center justify-between border-t px-5 py-3 text-xs text-muted-foreground">
                <span data-testid="text-page">
                  {((data.page - 1) * data.pageSize + 1).toLocaleString()}–{Math.min(data.page * data.pageSize, data.responseCount).toLocaleString()} of {data.responseCount.toLocaleString()}
                </span>
                <div className="flex items-center gap-1">
                  <Button variant="outline" size="icon" className="h-8 w-8" disabled={page <= 1 || isFetching}
                    onClick={() => setPage((p) => Math.max(1, p - 1))} aria-label="Previous page" data-testid="button-prev-page">
                    <ChevronLeft className="w-4 h-4" />
                  </Button>
                  <span className="px-2 tabular-nums">Page {data.page} of {totalPages}</span>
                  <Button variant="outline" size="icon" className="h-8 w-8" disabled={page >= totalPages || isFetching}
                    onClick={() => setPage((p) => p + 1)} aria-label="Next page" data-testid="button-next-page">
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
