import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DeliveryFeedbackAlerts } from "@workspace/api-client-react";
import { Bell } from "lucide-react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");

export function FeedbackNotifications({ tenantSlug, userId, manager, supportUnread }: {
  tenantSlug?: string; userId?: string; manager: boolean; supportUnread: number;
}) {
  const [, navigate] = useLocation();
  const client = useQueryClient();
  const key = ["delivery-feedback-alerts", tenantSlug, userId];
  const { data, isError, refetch } = useQuery<DeliveryFeedbackAlerts>({
    queryKey: key,
    queryFn: async () => {
      const r = await fetch(`${API}/api/delivery-feedback-alerts?tenant=${encodeURIComponent(tenantSlug!)}`);
      if (!r.ok) throw new Error("Could not load feedback alerts");
      const result = await r.json();
      if (!Array.isArray(result.alerts) || !Number.isInteger(result.unread)) {
        throw new Error("Unexpected feedback alert response");
      }
      return result;
    },
    enabled: manager && !!tenantSlug && !!userId,
    refetchInterval: 30_000,
  });
  const read = useMutation({
    mutationFn: async (alert: DeliveryFeedbackAlerts["alerts"][number]) => {
      const r = await fetch(`${API}/api/delivery-feedback-alerts/${alert.id}/read`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenant: tenantSlug }),
      });
      if (!r.ok) throw new Error("Could not mark the alert read. Please try again.");
      return alert;
    },
    onSuccess: (alert) => {
      client.setQueryData<DeliveryFeedbackAlerts>(key, (old) => old ? {
        unread: Math.max(0, old.unread - 1), alerts: old.alerts.filter(a => a.id !== alert.id),
      } : old);
      void client.invalidateQueries({ queryKey: key });
      navigate(`/${alert.jobType === "express_job" ? "express-jobs" : "jobs"}/${alert.jobId}`);
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const unread = supportUnread + (manager ? data?.unread ?? 0 : 0);
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button variant="ghost" size="icon" className="w-8 h-8 relative text-muted-foreground"
        aria-label={unread ? `${unread} unread notifications` : "Notifications"}>
        <Bell className="w-[17px] h-[17px]" />
        {unread > 0 && <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-semibold flex items-center justify-center tabular-nums">
          {unread > 99 ? "99+" : unread}
        </span>}
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-2rem)] max-h-[65vh] overflow-y-auto">
      <DropdownMenuLabel>Workshop notifications</DropdownMenuLabel>
      <DropdownMenuItem onSelect={() => navigate(`/settings/support${tenantSlug ? `?tenant=${tenantSlug}` : ""}`)}>
        Support replies{supportUnread > 0 ? ` (${supportUnread} unread)` : ""}
      </DropdownMenuItem>
      {manager && <>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Low post-delivery experience ratings</DropdownMenuLabel>
        {isError ? <DropdownMenuItem onSelect={e => { e.preventDefault(); void refetch(); }}>Could not load alerts. Retry</DropdownMenuItem>
          : !data ? <p className="px-2 py-2 text-xs text-muted-foreground">Loading feedback alerts…</p>
          : !data.alerts.length ? <p className="px-2 py-2 text-xs text-muted-foreground">No unread feedback alerts.</p>
          : data.alerts.map(alert => <DropdownMenuItem key={alert.id} disabled={read.isPending}
            className="flex-col items-start gap-1 cursor-pointer"
            onSelect={e => { e.preventDefault(); read.mutate(alert); }}>
            <span className="font-medium">{alert.jobRef} · Experience {alert.rating}/5</span>
            <span className="text-xs text-muted-foreground">{new Date(alert.submittedAt).toLocaleString()} · Open job & mark read</span>
          </DropdownMenuItem>)}
        {!!data?.alerts.length && <p className="px-2 py-2 text-xs text-muted-foreground">
          Read status is shared with this workshop’s Owners and Admins.
          {data.unread > data.alerts.length ? " Showing the newest 50; open alerts to see more." : ""}
        </p>}
      </>}
    </DropdownMenuContent>
  </DropdownMenu>;
}
