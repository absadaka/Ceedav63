import { db, jobNotesTable, jobPartsTable } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { parseCheckIn } from "./jobCheckIn.js";
import { JobTransitionBlocked } from "./jobTransitionPolicy.js";

/** Called under the job row lock, without creating or depending on a report. */
export async function requireExpressCompletion(tx: Pick<typeof db, "select">, jobId: string, tenantId: string) {
  const [intake] = await tx.select({ note: jobNotesTable.note }).from(jobNotesTable).where(and(
    eq(jobNotesTable.job_id, jobId), eq(jobNotesTable.tenant_id, tenantId),
    eq(jobNotesTable.type, "check_in"),
  )).limit(1);
  if (!parseCheckIn(intake?.note)) throw new JobTransitionBlocked(
    "Complete vehicle check-in before completing this Express job.", "check_in_required");
  const [item] = await tx.select({ id: jobPartsTable.id }).from(jobPartsTable).where(and(
    eq(jobPartsTable.job_id, jobId), eq(jobPartsTable.tenant_id, tenantId),
  )).limit(1);
  if (!item) throw new JobTransitionBlocked(
    "Add at least one service or part before completing the Express job.", "work_items_required");
}
