import { useEffect, useState } from "react";

export type WorkTimeLog = {
  id: string; started_at: string; ended_at: string | null; notes?: string | null;
};
/** Mirrors the server's marker for technician inspection sessions. */
export const isInspectionLog = (log: WorkTimeLog) => !!log.notes?.startsWith("Inspection — ");
const format = (value: number) => `${Math.floor(value / 3600).toString().padStart(2,"0")}:${Math.floor(value / 60 % 60).toString().padStart(2,"0")}:${(value % 60).toString().padStart(2,"0")}`;

export function JobWorkTimer({ logs = [], variant = "combined", includeInspection }: {
  logs?: WorkTimeLog[]; variant?: "combined" | "timers" | "logs"; includeInspection?: boolean;
}) {
  const [now, setNow] = useState(Date.now());
  const running = logs.some(log => !log.ended_at);
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [running]);
  const seconds = (log: WorkTimeLog) => Math.max(0, Math.floor(((log.ended_at ? Date.parse(log.ended_at) : now) - Date.parse(log.started_at)) / 1000));
  const groups = [
    { label: "Inspection timer", logs: logs.filter(isInspectionLog), help: "Starts when the technician presses Start Inspection and stops when findings are submitted." },
    { label: "Work timer", logs: logs.filter(log => !isInspectionLog(log)), help: "Starts with work, stops when leaving Work Started, and resumes in a new session." },
  ].filter((group, index) => index === 1 || includeInspection || group.logs.length > 0);
  if (variant === "logs") return logs.length ? <div className="overflow-x-auto">
    <table className="w-full min-w-[540px] text-left text-sm">
      <thead><tr className="border-b text-muted-foreground"><th scope="col" className="pb-3 pr-4">Timer</th><th scope="col" className="pb-3 pr-4">Started</th><th scope="col" className="pb-3 pr-4">Ended</th><th scope="col" className="pb-3">Duration</th></tr></thead>
      <tbody>{logs.map(log=><tr key={log.id} className="border-b last:border-0">
        <td className="py-3 pr-4">{isInspectionLog(log)?"Inspection":"Work"}</td>
        <td className="py-3 pr-4">{new Date(log.started_at).toLocaleString()}</td>
        <td className="py-3 pr-4">{log.ended_at?new Date(log.ended_at).toLocaleString():"Running"}</td>
        <td className="py-3 font-mono tabular-nums">{format(seconds(log))}</td>
      </tr>)}</tbody>
    </table>
  </div>:<p className="text-sm text-muted-foreground">No time logs recorded yet.</p>;
  return <section className={variant==="combined"?"rounded-xl border bg-background p-4 space-y-3":"space-y-3"}>
    {groups.map(group => {
      const active = group.logs.some(log => !log.ended_at);
      const activeWork = active && group.label === "Work timer";
      return <div key={group.label} data-testid={activeWork ? "running-work-timer" : undefined}
        className={activeWork ? "space-y-2 rounded-xl border-2 border-primary bg-primary/5 p-4 shadow-sm" : "space-y-1"}>
        {activeWork && <p role="status" className="flex items-center gap-2 text-sm font-bold text-primary">
          <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-primary motion-safe:animate-pulse" />
          Technician working · Live timer
        </p>}
        <div className="flex flex-wrap justify-between gap-2"><h2 className="font-semibold">{group.label} · {active ? "Running" : "Stopped"}</h2>
          <span className={`${activeWork ? "text-3xl font-bold text-primary" : "text-xl"} font-mono tabular-nums`}>{format(group.logs.reduce((sum, log) => sum + seconds(log), 0))}</span></div>
        <p className="text-sm text-muted-foreground">Internal time. {group.help}</p>
        {variant==="combined" && group.logs.length > 0 && <details><summary className="cursor-pointer text-sm">Time log ({group.logs.length} sessions)</summary>
          {group.logs.map(log => <div key={log.id} className="border-t py-2 text-sm">
            {new Date(log.started_at).toLocaleString()} → {log.ended_at ? new Date(log.ended_at).toLocaleString() : "Running"} · {format(seconds(log))}
          </div>)}</details>}
      </div>;
    })}
  </section>;
}
