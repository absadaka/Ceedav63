import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TechnicianAlerts } from "@workspace/api-client-react";
import { Bell } from "lucide-react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
const alertTitle = (kind: string) => kind === "approved" ? "Approved job assigned" : "New job assigned";

export function TechnicianNotifications({ tenant, userId }: { tenant?: string; userId?: string }) {
  const [, navigate] = useLocation();
  const client = useQueryClient();
  const key = ["technician-alerts", tenant, userId];
  const seen = useRef<{ account: string; ids: Set<string> } | null>(null);
  const account = `${tenant}:${userId}`;
  const query = useQuery<TechnicianAlerts>({
    queryKey: key, enabled: !!tenant && !!userId,
    queryFn: async () => {
      const response = await fetch(`${API}/api/technician-alerts?tenant=${encodeURIComponent(tenant!)}`);
      if (!response.ok) throw new Error("Could not load job notifications.");
      const data = await response.json();
      if (!Array.isArray(data.alerts) || !Number.isInteger(data.unread)) throw new Error("Invalid job notification response.");
      return data;
    },
    refetchInterval: 10_000,
  });
  useEffect(() => {
    if (!query.data) return;
    const previous = seen.current?.account === account ? seen.current.ids : null;
    const fresh = query.data.alerts.filter(alert => !alert.read && previous && !previous.has(alert.id));
    if (fresh.length) {
      toast.info(fresh.length === 1 ? `${alertTitle(fresh[0].kind)} · ${fresh[0].jobRef}` : `${fresh.length} new job notifications`);
      void client.invalidateQueries({ queryKey: ["technician-jobs"] });
    }
    seen.current = { account, ids: new Set(query.data.alerts.map(alert => alert.id)) };
  }, [query.data, account, client]);
  const open = useMutation({
    mutationFn: async (alert: TechnicianAlerts["alerts"][number]) => {
      if (!alert.read) {
        const response = await fetch(`${API}/api/technician-alerts/read?tenant=${encodeURIComponent(tenant!)}`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: alert.id }),
        });
        if (!response.ok) throw new Error("Could not open this notification. Refresh and try again.");
      }
      return alert;
    },
    onSuccess: alert => {
      client.setQueryData<TechnicianAlerts>(key, old => old ? {
        unread: Math.max(0, old.unread - (alert.read ? 0 : 1)),
        alerts: old.alerts.map(item => item.id === alert.id ? { ...item, read: true } : item),
      } : old);
      void client.invalidateQueries({ queryKey: key });
      navigate(`/${alert.jobType === "express_job" ? "express-jobs" : "jobs"}/${alert.jobId}?tenant=${encodeURIComponent(tenant!)}`);
    },
    onError: (error: Error) => { toast.error(error.message); void query.refetch(); },
  });
  const unread = query.data?.unread ?? 0;
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button variant="ghost" size="icon" className="w-8 h-8 relative text-muted-foreground"
        data-testid="technician-notifications" aria-label={unread ? `${unread} unread job notifications` : "Job notifications"}>
        <Bell className="w-[17px] h-[17px]" />
        {unread > 0 && <span className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full bg-red-500 text-white text-[9px] flex items-center justify-center">{unread > 99 ? "99+" : unread}</span>}
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-2rem)] max-h-[65vh] overflow-y-auto">
      <DropdownMenuLabel>Job notifications</DropdownMenuLabel>
      {query.isError ? <DropdownMenuItem onSelect={event => { event.preventDefault(); void query.refetch(); }}>Could not load notifications. Retry</DropdownMenuItem>
        : !query.data ? <p className="p-2 text-xs text-muted-foreground">Loading notifications…</p>
        : !query.data.alerts.length ? <p className="p-2 text-xs text-muted-foreground">No assigned job notifications.</p>
        : query.data.alerts.map(alert => <DropdownMenuItem key={alert.id} disabled={open.isPending}
          className="flex-col items-start gap-1 cursor-pointer" data-unread={!alert.read}
          onSelect={() => open.mutate(alert)}>
          <span className={alert.read ? "" : "font-semibold"}>{alertTitle(alert.kind)}{!alert.read ? " · New" : ""}</span>
          <span>{alert.jobRef} · {alert.jobType === "express_job" ? "Express" : "Job Card"}</span>
          <span className="text-xs text-muted-foreground">{new Date(alert.createdAt).toLocaleString()}</span>
        </DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}
