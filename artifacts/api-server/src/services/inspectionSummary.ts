import { and, desc, eq, isNull } from "drizzle-orm";
import { db, jobsTable, jobNotesTable, jobAssignmentsTable, quotationsTable } from "@workspace/db";
import { hasManualInspection } from "../lib/inspectionWorkflow.js";
import { openInspectionLog } from "../lib/workTimer.js";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Job = typeof jobsTable.$inferSelect;
type Actor = { id: string; tenantId: string; role: string };
export const INSPECTION_SUMMARY_TYPE = "inspection_summary";
const fail = (message: string, status = 409): never => { throw Object.assign(new Error(message), { status }); };

/** Both roles obey the same current-stage and quotation locks, including stale open dialogs. */
export async function editableInspection(tx: Tx, jobId: string, actor: Actor) {
  const [job] = await tx.select().from(jobsTable).where(and(eq(jobsTable.id, jobId), eq(jobsTable.tenant_id, actor.tenantId))).for("update");
  if (!job) fail("Job not found.", 404);
  if (job.type !== "service_job" || !["on_hold", "qc"].includes(job.status)) fail("Inspection notes are only editable during Inspection or draft Estimation.");
  if (!["owner", "admin", "technician"].includes(actor.role)) fail("Only the inspecting technician, Admin or Owner can write inspection summaries.", 403);
  const [quote] = job.quotation_id ? await tx.select().from(quotationsTable)
    .where(and(eq(quotationsTable.id, job.quotation_id), eq(quotationsTable.tenant_id, actor.tenantId))).for("update") : [];
  if (quote && (quote.status !== "draft" || quote.approved_at)) fail("The quotation has already been sent or approved. Inspection notes are locked.");
  const manual = await hasManualInspection(tx, job);
  if (actor.role === "technician") {
    const [assignment] = await tx.select({ id: jobAssignmentsTable.id }).from(jobAssignmentsTable).where(and(
      eq(jobAssignmentsTable.job_id, job.id), eq(jobAssignmentsTable.tenant_id, actor.tenantId),
      eq(jobAssignmentsTable.technician_id, actor.id), isNull(jobAssignmentsTable.released_at),
    ));
    if (job.technician_id !== actor.id && !assignment) fail("This job is not assigned to you.", 403);
    if (manual || job.status !== "on_hold" || !await openInspectionLog(tx, job)) fail("Start inspection before writing findings. Submitted or manually taken-over inspections are read-only.");
  } else if (job.status === "on_hold" && !manual) {
    fail("Wait for the technician to submit findings or use Force Inspection first.");
  }
  return job;
}

export async function latestInspectionSummary(tx: Pick<Tx, "select">, job: Pick<Job, "id" | "tenant_id">) {
  const [note] = await tx.select({ note: jobNotesTable.note }).from(jobNotesTable).where(and(
    eq(jobNotesTable.job_id, job.id), eq(jobNotesTable.tenant_id, job.tenant_id), eq(jobNotesTable.type, INSPECTION_SUMMARY_TYPE),
  )).orderBy(desc(jobNotesTable.created_at), desc(jobNotesTable.id)).limit(1);
  return note?.note ?? null;
}

/** Replace only our exact previous block; all unrelated/customer-edited quotation notes survive. */
export function quotationInspectionNotes(notes: string | null, summary: string, previous?: string | null) {
  const block = `Inspection summary:\n${summary}`;
  if (previous && notes?.includes(`Inspection summary:\n${previous}`)) return notes.replace(`Inspection summary:\n${previous}`, block);
  if (notes?.includes(block)) return notes;
  return notes?.trim() ? `${notes}\n\n${block}` : block;
}

/** Immutable note versions with an author, serialized by the caller's job-row lock. */
export async function saveInspectionSummary(tx: Tx, job: Job, summary: string, actorId: string) {
  const previous = await latestInspectionSummary(tx, job);
  if (previous === summary) return;
  if (job.quotation_id) {
    const [quote] = await tx.select().from(quotationsTable).where(and(
      eq(quotationsTable.id, job.quotation_id), eq(quotationsTable.tenant_id, job.tenant_id),
    )).for("update");
    if (quote && (quote.status !== "draft" || quote.approved_at)) fail("Inspection notes cannot change a sent or approved quotation.");
    if (quote) await tx.update(quotationsTable).set({
      notes: quotationInspectionNotes(quote.notes, summary, previous), updated_at: new Date(),
    }).where(and(eq(quotationsTable.id, quote.id), eq(quotationsTable.tenant_id, job.tenant_id)));
  }
  await tx.insert(jobNotesTable).values({
    tenant_id: job.tenant_id, job_id: job.id, type: INSPECTION_SUMMARY_TYPE, note: summary, created_by: actorId,
  });
}
