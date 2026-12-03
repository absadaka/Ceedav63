import { db, jobsTable, jobStatusHistoryTable } from "@workspace/db";
import { and, eq } from "drizzle-orm";

/**
 * Moves a job forward once its invoice is fully paid.
 * Job Cards: Work Done → Invoiced, so "Deliver the Vehicle" becomes available (delivery stays a manual step).
 * Other job types keep their previous behaviour: Invoiced → Paid.
 */
export async function advanceJobAfterInvoicePaid(jobId: string, opts: { allTypes?: boolean } = {}) {
  const [job] = await db.select({ status: jobsTable.status, tenant_id: jobsTable.tenant_id, type: jobsTable.type })
    .from(jobsTable).where(eq(jobsTable.id, jobId)).limit(1);
  if (!job) return;
  // Express remains Work Done through invoicing and payment; delivery is signed.
  if (job.type === "express_job") return;
  let from: string, to: string, note: string;
  if (job.type === "service_job") {
    if (job.status !== "completed") return;
    from = "completed"; to = "invoiced"; note = "Moved to Invoiced after invoice paid";
  } else if (job.status === "invoiced" && (opts.allTypes || job.type === "quick_repair")) {
    from = "invoiced"; to = "paid"; note = "Auto-advanced after invoice paid";
  } else return;
  // Conditional update so a concurrent manual move is never overwritten or double-logged.
  const moved = await db.update(jobsTable).set({ status: to as any, updated_at: new Date() })
    .where(and(eq(jobsTable.id, jobId), eq(jobsTable.status, from as any))).returning({ id: jobsTable.id });
  if (!moved.length) return;
  await db.insert(jobStatusHistoryTable).values({ job_id: jobId, tenant_id: job.tenant_id, from_status: from as any, to_status: to as any, note });
}
