import { useEffect, useState } from "react";

export type WorkTimeLog = {
  id: string; started_at: string; ended_at: string | null; notes?: string | null;
};
/** Mirrors the server's marker for technician inspection sessions. */
export const isInspectionLog = (log: WorkTimeLog) => !!log.notes?.startsWith("Inspection — ");
const format = (value: number) => `${Math.floor(value / 3600).toString().padStart(2,"0")}:${Math.floor(value / 60 % 60).toString().padStart(2,"0")}:${(value % 60).toString().padStart(2,"0")}`;

export function JobWorkTimer({ logs = [] }: { logs?: WorkTimeLog[] }) {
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
  ].filter((group, index) => index === 1 || group.logs.length > 0);
  return <section className="rounded-xl border bg-background p-4 space-y-3">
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
        {group.logs.length > 0 && <details><summary className="cursor-pointer text-sm">Time log ({group.logs.length} sessions)</summary>
          {group.logs.map(log => <div key={log.id} className="border-t py-2 text-sm">
            {new Date(log.started_at).toLocaleString()} → {log.ended_at ? new Date(log.ended_at).toLocaleString() : "Running"} · {format(seconds(log))}
          </div>)}</details>}
      </div>;
    })}
  </section>;
}
