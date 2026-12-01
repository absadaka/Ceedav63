import { and, eq, isNull } from "drizzle-orm";
import { jobTimeLogsTable } from "@workspace/db";

/**
 * Inspection and Work Started timers share job_time_logs. The note prefix marks
 * inspection sessions so their time is reported separately from work time.
 * Inspection sessions start only when the technician presses Start Inspection.
 */
export const INSPECTION_LOG_NOTE = "Inspection — technician inspection time";
export const WORK_LOG_NOTE = "Work started — automatic time log";
export const isInspectionLog = (log: { notes?: string | null }) => !!log.notes?.startsWith("Inspection — ");

const minutesBetween = (start: Date | string, end: Date) => Math.max(0, Math.round((end.getTime() - new Date(start).getTime()) / 60000));

async function openLogs(tx: any, job: any) {
  return tx.select().from(jobTimeLogsTable).where(and(
    eq(jobTimeLogsTable.tenant_id, job.tenant_id), eq(jobTimeLogsTable.job_id, job.id),
    isNull(jobTimeLogsTable.ended_at),
  ));
}

export async function closeTimeLog(tx: any, log: any, now: Date) {
  const [closed] = await tx.update(jobTimeLogsTable).set({ ended_at: now, minutes: minutesBetween(log.started_at, now) })
    .where(eq(jobTimeLogsTable.id, log.id)).returning();
  return closed;
}

/** Keeps stage timers consistent with a status change. */
export async function updateWorkTimer(tx: any, job: any, status: string, actor: string | null, now: Date) {
  if (job.status === status) return;
  const open = await openLogs(tx, job);
  for (const log of open) {
    const keep = isInspectionLog(log) ? status === "on_hold" : status === "in_progress";
    if (!keep) await closeTimeLog(tx, log, now);
  }
  if (status === "in_progress" && !open.some((log: any) => !isInspectionLog(log))) {
    await tx.insert(jobTimeLogsTable).values({
      tenant_id: job.tenant_id, job_id: job.id, technician_id: actor, started_at: now, notes: WORK_LOG_NOTE,
    });
  }
}

export async function openInspectionLog(tx: any, job: any) {
  return (await openLogs(tx, job)).find(isInspectionLog);
}

export async function startInspectionTimer(tx: any, job: any, actor: string, now: Date) {
  const [log] = await tx.insert(jobTimeLogsTable).values({
    tenant_id: job.tenant_id, job_id: job.id, technician_id: actor, started_at: now, notes: INSPECTION_LOG_NOTE,
  }).returning();
  return log;
}
