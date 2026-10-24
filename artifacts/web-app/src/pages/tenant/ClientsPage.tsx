import { useState, useEffect, useCallback, useRef } from "react";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { useLocation } from "wouter";
import {
  Users, Plus, Search, MoreHorizontal, Building2, User, Car, X, Loader2,
  ChevronLeft, ChevronRight, Pencil, Trash2, ExternalLink, CalendarCheck,
  Phone, Mail, AlertCircle, RotateCw,
} from "lucide-react";
import { Button }   from "@/components/ui/button";
import { Input }    from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import CustomerDrawer, { type ClientRow } from "@/components/CustomerDrawer";
import BookingDrawer from "@/components/BookingDrawer";
import { cn } from "@/lib/utils";

import { getTenantSlug } from "@/lib/tenant";
import { getSession } from "@/hooks/useAuth";
const LIMIT = 25;

interface ClientListRow extends ClientRow {
  vehicle_count: number;
  last_visit: string | null;
  created_at: string;
}

interface ListResponse {
  data: ClientListRow[];
  total: number;
  page: number;
  limit: number;
}

type TypeFilter = "all" | "individual" | "company";
const TYPE_LABEL: Record<TypeFilter, string> = { all: "All", individual: "Individual", company: "Company" };

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(w => w[0] ?? "").join("").toUpperCase() || "?";
}

function fmtDate(iso: string | null) {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString("en-AE", { day: "numeric", month: "short", year: "numeric" });
}

function RowsSkeleton() {
  return (
    <ul aria-hidden className="divide-y divide-border">
      {Array.from({ length: 7 }).map((_, i) => (
        <li key={i} className="flex items-center gap-4 px-4 py-3.5">
          <Skeleton className="w-9 h-9 rounded-full shrink-0" />
          <div className="flex-1 space-y-1.5"><Skeleton className="h-3.5 w-40" /><Skeleton className="h-3 w-24" /></div>
          <Skeleton className="h-3.5 w-28 hidden md:block" />
          <Skeleton className="h-3.5 w-40 hidden lg:block" />
          <Skeleton className="h-5 w-10 rounded-full" />
        </li>
      ))}
    </ul>
  );
}

export default function ClientsPage() {
  const TENANT = getTenantSlug();
  const [, navigate] = useLocation();
  const qc           = useQueryClient();
  const searchRef    = useRef<HTMLInputElement>(null);
  const [search,  setSearch]  = useState("");
  const [deb,     setDeb]     = useState("");
  const [typeF,   setTypeF]   = useState<TypeFilter>("all");
  const [page,    setPage]    = useState(1);
  const [drawerOpen, setDrawer] = useState(false);
  const [editing, setEditing]   = useState<ClientListRow | null>(null);
  const [delTarget, setDelTarget] = useState<ClientListRow | null>(null);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [bookingClientId, setBookingClientId] = useState<string | null>(null);

  // Debounce + trim; reset page in the same update so no stale-page request fires.
  useEffect(() => {
    const next = search.trim();
    if (next === deb) return;
    const t = setTimeout(() => { setDeb(next); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search, deb]);

  // "/" focuses search (unless typing elsewhere)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) && !el.isContentEditable) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const changeType = (t: TypeFilter) => { setTypeF(t); setPage(1); };
  const clearSearch = () => { setSearch(""); setDeb(""); setPage(1); searchRef.current?.focus(); };
  const resetAll = () => { setSearch(""); setDeb(""); setTypeF("all"); setPage(1); searchRef.current?.focus(); };

  const { data, isLoading, isFetching, isPlaceholderData, error, refetch } = useQuery<ListResponse>({
    queryKey: ["clients", TENANT, { search: deb, type: typeF, page, limit: LIMIT }],
    queryFn: async ({ signal }) => {
      const qs = new URLSearchParams({
        tenant: TENANT,
        ...(deb && { search: deb }),
        ...(typeF !== "all" && { type: typeF }),
        page: String(page),
        limit: String(LIMIT),
      });
      const res = await fetch(`/api/clients?${qs}`, { signal, credentials: "include" });
      if (!res.ok) throw new Error(`Could not load customers (${res.status})`);
      return res.json();
    },
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });

  const totalPages = data ? Math.max(1, Math.ceil(data.total / LIMIT)) : 1;

  // If deletion empties the last page, step back
  useEffect(() => {
    if (data && !isPlaceholderData && page > totalPages) setPage(totalPages);
  }, [data, isPlaceholderData, page, totalPages]);

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/clients/${id}?tenant=${TENANT}`, { method: "DELETE", credentials: "include" });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error((d as { error?: string }).error ?? "Delete failed. Please try again.");
      }
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["clients"] }); setDelTarget(null); },
  });

  const openCreate  = useCallback(() => { setEditing(null); setDrawer(true); }, []);
  const openEdit    = useCallback((c: ClientListRow) => { setEditing(c); setDrawer(true); }, []);
  const closeDrawer = useCallback(() => { setDrawer(false); setEditing(null); }, []);
  const isFinance   = getSession()?.role === "cashier";

  const typing   = search.trim() !== deb;
  const pending  = typing || (isFetching && isPlaceholderData);
  const filtered = Boolean(deb) || typeF !== "all";
  const rows     = data?.data ?? [];
  const from     = data && data.total ? (page - 1) * LIMIT + 1 : 0;
  const to       = data ? Math.min(page * LIMIT, data.total) : 0;

  const status = isLoading ? "Loading customers"
    : error ? "Customers failed to load"
    : pending ? "Searching"
    : data ? `${data.total.toLocaleString()} ${data.total === 1 ? "customer" : "customers"}${deb ? ` matching "${deb}"` : ""}${typeF !== "all" ? ` (${TYPE_LABEL[typeF].toLowerCase()})` : ""}`
    : "";

  return (
    <div>
      <div className="-mx-6 -mt-6 px-6 pt-6 pb-4 bg-white space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="page-title">Customers</h1>
            <p className="text-sm text-muted-foreground mt-0.5">Find contact details and vehicle history fast.</p>
          </div>
          {!isFinance && (
            <Button size="sm" className="gap-1.5 shrink-0" onClick={openCreate} data-testid="button-new-customer">
              <Plus className="w-4 h-4" />New customer
            </Button>
          )}
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center gap-3">
          <form role="search" className="relative flex-1 max-w-2xl" onSubmit={e => { e.preventDefault(); setDeb(search.trim()); setPage(1); }}>
            <label htmlFor="customer-search" className="sr-only">Search customers by name, company, phone or email</label>
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
            <Input
              id="customer-search"
              ref={searchRef}
              type="search"
              autoComplete="off"
              placeholder="Search by name, company, phone or email"
              className="pl-10 pr-20 h-11 text-[15px] [&::-webkit-search-cancel-button]:hidden"
              value={search}
              onChange={e => setSearch(e.target.value)}
              onKeyDown={e => { if (e.key === "Escape" && search) { e.preventDefault(); clearSearch(); } }}
              aria-describedby="customer-search-status"
              data-testid="input-search-customers"
            />
            <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
              {pending && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" aria-hidden />}
              {search ? (
                <button type="button" onClick={clearSearch} aria-label="Clear search"
                  className="h-7 w-7 inline-flex items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  data-testid="button-clear-search">
                  <X className="w-4 h-4" />
                </button>
              ) : (
                <kbd className="hidden sm:inline-flex h-6 items-center rounded border border-border bg-muted px-1.5 text-[11px] font-mono text-muted-foreground" aria-hidden>/</kbd>
              )}
            </div>
          </form>

          <div role="group" aria-label="Customer type" className="inline-flex self-start border border-border rounded-md overflow-hidden text-sm">
            {(["all", "individual", "company"] as TypeFilter[]).map(t => (
              <button
                key={t} type="button" aria-pressed={typeF === t}
                onClick={() => changeType(t)}
                className={cn(
                  "px-3.5 h-11 lg:h-9 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  typeF === t ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-muted",
                )}
                data-testid={`filter-type-${t}`}
              >
                {TYPE_LABEL[t]}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 min-h-5 text-sm">
          <p id="customer-search-status" role="status" aria-live="polite" className="text-muted-foreground" data-testid="text-results-status">
            {status}
          </p>
          {filtered && !isLoading && (
            <button type="button" onClick={resetAll} className="text-primary font-medium hover:underline focus-visible:outline-none focus-visible:underline" data-testid="button-reset-filters">
              Reset
            </button>
          )}
        </div>
      </div>

      <div className="-mx-6 h-6 bg-gradient-to-b from-white to-[#f2f3ff]" />

      <div className="-mx-6 -mb-6 px-6 pb-6 bg-[#f2f3ff] space-y-4">
        <div className={cn("rounded-lg border border-border bg-background overflow-hidden transition-opacity", pending && !isLoading && "opacity-60")} aria-busy={isFetching}>
          <div className="hidden md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_5rem_7.5rem_2.5rem] lg:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1.6fr)_5rem_7.5rem_2.5rem] gap-4 px-4 py-2.5 border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
            <span>Customer</span><span>Phone</span><span className="hidden lg:block">Email</span><span>Vehicles</span><span>Last visit</span><span />
          </div>

          {isLoading ? <RowsSkeleton /> : error && !data ? (
            <div className="px-4 py-16 flex flex-col items-center text-center gap-3" role="alert">
              <AlertCircle className="w-9 h-9 text-destructive/70" />
              <div>
                <p className="font-medium">Customers could not be loaded</p>
                <p className="text-sm text-muted-foreground mt-0.5">{(error as Error).message}. Check your connection and try again.</p>
              </div>
              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => refetch()} data-testid="button-retry">
                <RotateCw className="w-3.5 h-3.5" />Retry
              </Button>
            </div>
          ) : !rows.length ? (
            <div className="px-4 py-16 flex flex-col items-center text-center gap-3">
              <Users className="w-10 h-10 text-muted-foreground/30" />
              {filtered ? (
                <>
                  <div>
                    <p className="font-medium">No customers match {deb ? <>"{deb}"</> : "this filter"}</p>
                    <p className="text-sm text-muted-foreground mt-0.5">Try part of a name or phone number, e.g. the last 4 digits.</p>
                  </div>
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button size="sm" variant="outline" onClick={resetAll} data-testid="button-empty-reset">Clear search and filters</Button>
                    {!isFinance && <Button size="sm" className="gap-1.5" onClick={openCreate}><Plus className="w-4 h-4" />New customer</Button>}
                  </div>
                </>
              ) : (
                <>
                  <p className="font-medium">No customers yet</p>
                  {!isFinance && <Button size="sm" className="gap-1.5" onClick={openCreate} data-testid="button-empty-add"><Plus className="w-4 h-4" />Add customer</Button>}
                </>
              )}
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {rows.map(c => {
                const last = fmtDate(c.last_visit);
                return (
                  <li key={c.id}
                    className="relative grid grid-cols-[minmax(0,1fr)_2.5rem] md:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_5rem_7.5rem_2.5rem] lg:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1.6fr)_5rem_7.5rem_2.5rem] gap-x-4 gap-y-1 items-center px-4 py-3 hover:bg-muted/40 focus-within:bg-muted/40 transition-colors"
                    data-testid={`row-customer-${c.id}`}>
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar className="w-9 h-9 shrink-0">
                        <AvatarFallback className="text-xs bg-primary/10 text-primary font-semibold">{initials(c.name)}</AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <button type="button" onClick={() => navigate(`/customers/${c.id}`)}
                          className="font-medium text-[14px] leading-tight text-left truncate max-w-full after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
                          data-testid={`link-customer-${c.id}`}>
                          {c.name}
                        </button>
                        <p className="text-xs text-muted-foreground leading-tight flex items-center gap-1 truncate">
                          {c.type === "company" ? <Building2 className="w-3 h-3 shrink-0" /> : <User className="w-3 h-3 shrink-0" />}
                          <span className="truncate">{c.company || (c.type === "company" ? "Company" : "Individual")}</span>
                        </p>
                        {/* Mobile contact line */}
                        <div className="md:hidden mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[13px] text-muted-foreground">
                          {c.phone && <a href={`tel:${c.phone.replace(/\s+/g, "")}`} className="relative z-10 inline-flex items-center gap-1 hover:text-primary hover:underline"><Phone className="w-3 h-3" />{c.phone}</a>}
                          {c.email && <a href={`mailto:${c.email}`} className="relative z-10 inline-flex min-w-0 max-w-full items-center gap-1 hover:text-primary hover:underline"><Mail className="w-3 h-3 shrink-0" /><span className="truncate">{c.email}</span></a>}
                          <span className="inline-flex items-center gap-1"><Car className="w-3 h-3" />{c.vehicle_count}</span>
                          {last && <span>Last visit {last}</span>}
                        </div>
                      </div>
                    </div>
                    <div className="hidden md:block text-[13px] tabular-nums truncate">
                      {c.phone
                        ? <a href={`tel:${c.phone.replace(/\s+/g, "")}`} className="relative z-10 hover:text-primary hover:underline">{c.phone}</a>
                        : <span className="text-muted-foreground">No phone</span>}
                    </div>
                    <div className="hidden lg:block text-[13px] truncate">
                      {c.email
                        ? <a href={`mailto:${c.email}`} className="relative z-10 inline-flex items-center gap-1 max-w-full text-muted-foreground hover:text-primary hover:underline"><Mail className="w-3 h-3 shrink-0" /><span className="truncate">{c.email}</span></a>
                        : <span className="text-muted-foreground">No email</span>}
                    </div>
                    <div className="hidden md:inline-flex items-center gap-1 text-[13px] text-muted-foreground" aria-label={`${c.vehicle_count} vehicles`}>
                      <Car className="w-3.5 h-3.5" />{c.vehicle_count}
                    </div>
                    <div className="hidden md:block text-[13px] text-muted-foreground">{last ?? "No visits"}</div>
                    <div className="relative z-10 row-start-1 col-start-2 md:col-start-auto md:row-start-auto">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Actions for ${c.name}`} data-testid={`button-actions-${c.id}`}>
                            <MoreHorizontal className="w-4 h-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-44">
                          <DropdownMenuItem onClick={() => navigate(`/customers/${c.id}`)}>
                            <ExternalLink className="w-3.5 h-3.5 mr-2" />View
                          </DropdownMenuItem>
                          {!isFinance && (
                            <>
                              <DropdownMenuItem onClick={() => openEdit(c)}><Pencil className="w-3.5 h-3.5 mr-2" />Edit</DropdownMenuItem>
                              <DropdownMenuItem onClick={() => { setBookingClientId(c.id); setBookingOpen(true); }}>
                                <CalendarCheck className="w-3.5 h-3.5 mr-2" />New Booking
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => { deleteMutation.reset(); setDelTarget(c); }}>
                                <Trash2 className="w-3.5 h-3.5 mr-2" />Delete
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {error && data && (
          <p role="alert" className="text-sm text-destructive flex items-center gap-2">
            <AlertCircle className="w-4 h-4" />Could not refresh results.
            <button type="button" className="underline font-medium" onClick={() => refetch()}>Retry</button>
          </p>
        )}

        {data && data.total > 0 && (
          <nav aria-label="Pagination" className="flex items-center justify-between text-sm text-muted-foreground">
            <span data-testid="text-pagination">Showing {from}–{to} of {data.total.toLocaleString()}</span>
            {totalPages > 1 && (
              <div className="flex items-center gap-2">
                <span className="hidden sm:inline">Page {page} of {totalPages}</span>
                <Button variant="outline" size="icon" className="h-8 w-8" aria-label="Previous page" disabled={page === 1 || pending} onClick={() => setPage(p => Math.max(1, p - 1))} data-testid="button-prev-page">
                  <ChevronLeft className="w-4 h-4" />
                </Button>
                <Button variant="outline" size="icon" className="h-8 w-8" aria-label="Next page" disabled={page >= totalPages || pending} onClick={() => setPage(p => p + 1)} data-testid="button-next-page">
                  <ChevronRight className="w-4 h-4" />
                </Button>
              </div>
            )}
          </nav>
        )}

        <CustomerDrawer
          open={drawerOpen}
          onClose={closeDrawer}
          client={editing}
          onSuccess={() => qc.invalidateQueries({ queryKey: ["clients"] })}
        />

        <AlertDialog open={Boolean(delTarget)} onOpenChange={open => { if (!open && !deleteMutation.isPending) setDelTarget(null); }}>
          <AlertDialogContent onEscapeKeyDown={e => { if (deleteMutation.isPending) e.preventDefault(); }}>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete customer?</AlertDialogTitle>
              <AlertDialogDescription>
                This will remove <strong>{delTarget?.name}</strong> from your CRM. Their service history is preserved.
              </AlertDialogDescription>
            </AlertDialogHeader>
            {deleteMutation.isError && (
              <p role="alert" className="text-sm text-destructive flex items-center gap-2 rounded-md bg-destructive/10 px-3 py-2">
                <AlertCircle className="w-4 h-4 shrink-0" />{deleteMutation.error.message}
              </p>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleteMutation.isPending}>Cancel</AlertDialogCancel>
              <Button
                variant="destructive"
                onClick={() => delTarget && deleteMutation.mutate(delTarget.id)}
                disabled={deleteMutation.isPending}
                data-testid="button-confirm-delete"
              >
                {deleteMutation.isPending ? "Deleting..." : deleteMutation.isError ? "Try again" : "Delete"}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <BookingDrawer
          open={bookingOpen}
          onClose={() => { setBookingOpen(false); setBookingClientId(null); }}
          defaultClientId={bookingClientId}
        />
      </div>
    </div>
  );
}
