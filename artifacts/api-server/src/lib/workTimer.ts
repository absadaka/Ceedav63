import { and, eq, isNull } from "drizzle-orm";
import { jobTimeLogsTable } from "@workspace/db";

// Called inside the stage-change transaction after locking the job.
export async function updateWorkTimer(tx: any, job: any, status: string, actor: string | null, now: Date) {
  if (job.status === status) return;
  const open = await tx.select().from(jobTimeLogsTable).where(and(
    eq(jobTimeLogsTable.tenant_id, job.tenant_id), eq(jobTimeLogsTable.job_id, job.id),
    isNull(jobTimeLogsTable.ended_at),
  ));
  if (status === "in_progress") {
    if (!open.length) await tx.insert(jobTimeLogsTable).values({
      tenant_id: job.tenant_id, job_id: job.id, technician_id: actor,
      started_at: now, notes: "Work started — automatic time log",
    });
  } else {
    for (const log of open) await tx.update(jobTimeLogsTable).set({
      ended_at: now, minutes: Math.max(0, Math.round((now.getTime() - new Date(log.started_at).getTime()) / 60000)),
    }).where(eq(jobTimeLogsTable.id, log.id));
  }
}
