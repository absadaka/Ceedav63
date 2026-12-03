import { and, desc, eq } from "drizzle-orm";
import { jobStatusHistoryTable } from "@workspace/db";

export const workDispatchNote = (quote: { ref: string; approved_at?: Date | string | null }) =>
  `Sent to technician to start work · ${quote.ref} · approval ${quote.approved_at ? new Date(quote.approved_at).toISOString() : "legacy"}`;

/** A handoff applies only to the current approval and uninterrupted Estimation stage. */
export async function getWorkDispatch(tx: any, job: any, quote: any) {
  if (job.type !== "service_job" || job.status !== "qc" || quote?.status !== "approved") return null;
  const [latest] = await tx.select().from(jobStatusHistoryTable).where(and(
    eq(jobStatusHistoryTable.job_id, job.id), eq(jobStatusHistoryTable.tenant_id, job.tenant_id),
  )).orderBy(desc(jobStatusHistoryTable.created_at), desc(jobStatusHistoryTable.id)).limit(1);
  if (!latest || latest.from_status !== "qc" || latest.to_status !== "qc" ||
      latest.note !== workDispatchNote(quote)) return null;
  return { sent_at: latest.created_at, sent_by: latest.changed_by };
}
