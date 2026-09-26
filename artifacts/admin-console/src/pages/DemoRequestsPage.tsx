import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarClock, Search, UserRound, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

const API = "/api";
const STATUSES = [
  { value: "requested", label: "Requested" },
  { value: "contacted", label: "Contacted" },
  { value: "demo_scheduled", label: "Demo scheduled" },
  { value: "qualified", label: "Qualified" },
  { value: "won", label: "Won" },
  { value: "lost", label: "Lost" },
] as const;

type DemoStatus = typeof STATUSES[number]["value"];
interface DemoRequest {
  id: string;
  name: string;
  email: string;
  phone: string;
  workshop: string;
  team_size: string | null;
  notes: string | null;
  preferred_at: string;
  status: DemoStatus;
  created_at: string;
  updated_at: string;
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString("en-GB", {
    weekday: "short", day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}

export default function DemoRequestsPage() {
  const [search, setSearch] = useState("");
  const queryClient = useQueryClient();
  const { data, isLoading, isError, refetch } = useQuery<{ requests: DemoRequest[] }>({
    queryKey: ["admin-demo-requests"],
    queryFn: async () => {
      const response = await fetch(`${API}/admin/demo-requests`, { credentials: "include" });
      if (!response.ok) throw new Error("Failed to load demo requests.");
      return response.json();
    },
    refetchInterval: 30_000,
  });

  const mutation = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: DemoStatus }) => {
      const response = await fetch(`${API}/admin/demo-requests/${id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ status }),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error ?? "Could not update lead status.");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-demo-requests"] });
      toast.success("Lead status updated.");
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Could not update lead status."),
  });

  const requests = data?.requests ?? [];
  const visibleRequests = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return requests;
    return requests.filter((request) => [
      request.name, request.email, request.phone, request.workshop,
      request.team_size ?? "", request.notes ?? "", request.status,
    ].some((value) => value.toLowerCase().includes(term)));
  }, [requests, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="page-title">Demo requests</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Newest-first inbox of requests submitted through the public demo form.
          </p>
        </div>
        <span className="text-xs text-muted-foreground">{requests.length} most recent leads</span>
      </div>

      <div className="rounded-md border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
        <strong>Scheduling note:</strong> “Preferred time” is the time the lead requested, not a confirmed appointment.
        The “Demo scheduled” pipeline status does not confirm a meeting. Confirm arrangements with the lead separately.
      </div>

      <div className="relative max-w-md">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
        <Input
          className="pl-9"
          placeholder="Search name, workshop, email, phone…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      <div className="bg-card border border-border rounded-lg overflow-hidden divide-y divide-border">
        {isLoading ? (
          <div className="p-5 space-y-4">
            {[1, 2, 3].map((item) => <Skeleton key={item} className="h-28 w-full" />)}
          </div>
        ) : isError ? (
          <div className="py-12 text-center space-y-3">
            <p className="text-sm text-destructive">Could not load demo requests.</p>
            <Button variant="outline" size="sm" onClick={() => refetch()}>Try again</Button>
          </div>
        ) : visibleRequests.length === 0 ? (
          <div className="py-14 text-center">
            <CalendarClock className="w-9 h-9 text-muted-foreground/30 mx-auto mb-3" />
            <p className="text-sm text-muted-foreground">
              {requests.length ? "No demo requests match your search." : "No demo requests yet."}
            </p>
          </div>
        ) : visibleRequests.map((request) => (
          <article key={request.id} className="p-5 flex flex-col lg:flex-row lg:items-start gap-4">
            <div className="w-9 h-9 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <UserRound className="w-4 h-4" />
            </div>
            <div className="flex-1 min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h2 className="font-semibold text-foreground">{request.name}</h2>
                <span className="text-xs text-muted-foreground">submitted {formatDateTime(request.created_at)}</span>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                <a className="text-primary hover:underline" href={`mailto:${request.email}`}>{request.email}</a>
                <a className="text-primary hover:underline" href={`tel:${request.phone}`}>{request.phone}</a>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                <span className="inline-flex items-center gap-1.5"><Wrench className="w-3.5 h-3.5" />{request.workshop}</span>
                {request.team_size && <span>Team size: {request.team_size}</span>}
              </div>
              <div className="rounded-md bg-muted/40 border border-border px-3 py-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Preferred time (requested only)</p>
                <p className="text-sm mt-0.5">{formatDateTime(request.preferred_at)}</p>
              </div>
              {request.notes && (
                <p className="text-sm text-muted-foreground whitespace-pre-wrap">{request.notes}</p>
              )}
            </div>
            <div className="flex flex-row lg:flex-col items-center lg:items-end gap-2 shrink-0">
              <span className={cn(
                "text-[10px] uppercase tracking-wide font-semibold",
                request.status === "won" ? "text-emerald-700" :
                  request.status === "lost" ? "text-slate-500" : "text-muted-foreground",
              )}>
                {STATUSES.find((status) => status.value === request.status)?.label ?? request.status}
              </span>
              <Select
                value={request.status}
                onValueChange={(status) => mutation.mutate({ id: request.id, status: status as DemoStatus })}
                disabled={mutation.isPending}
              >
                <SelectTrigger className="h-8 w-[170px] text-xs">
                  <SelectValue aria-label="Update lead status" />
                </SelectTrigger>
                <SelectContent>
                  {STATUSES.map((status) => (
                    <SelectItem key={status.value} value={status.value}>{status.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}