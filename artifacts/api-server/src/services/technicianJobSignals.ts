import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { db, jobAssignmentsTable, jobStatusHistoryTable, quotationsTable } from "@workspace/db";
import { workDispatchNote } from "../lib/workDispatch.js";

type SignalJob = { id: string; type: string | null; status: string; quotation_id: string | null; created_at: Date };
type History = { id: string; from_status: string | null; to_status: string; note: string | null; created_at: Date };
type Quote = { status: string; ref: string; approved_at: Date | null };

/** Same current-approval/uninterrupted-estimation rule as the work-start gate. */
export function approvedDispatch(job: Pick<SignalJob, "type" | "status">, quote?: Quote, history?: History) {
  return job.type === "service_job" && job.status === "qc" && quote?.status === "approved"
    && history?.from_status === "qc" && history.to_status === "qc" && history.note === workDispatchNote(quote)
    ? history : null;
}

/** Bulk projections: no per-card remote database queries, contacts or money. Caller scopes jobs to the user. */
export async function technicianJobSignals(tenantId: string, userId: string, jobs: SignalJob[]) {
  if (!jobs.length) return new Map<string, {
    work_dispatched: boolean; assignment_event: { id: string; at: Date };
    dispatch_event: { id: string; at: Date } | null;
  }>();
  const ids = jobs.map(j => j.id);
  const quoteIds = jobs.flatMap(j => j.quotation_id ? [j.quotation_id] : []);
  const [assignments, histories, quotes] = await Promise.all([
    db.selectDistinctOn([jobAssignmentsTable.job_id], {
      job_id: jobAssignmentsTable.job_id, id: jobAssignmentsTable.id, at: jobAssignmentsTable.assigned_at,
    }).from(jobAssignmentsTable).where(and(eq(jobAssignmentsTable.tenant_id, tenantId),
      eq(jobAssignmentsTable.technician_id, userId), isNull(jobAssignmentsTable.released_at),
      inArray(jobAssignmentsTable.job_id, ids)))
      .orderBy(jobAssignmentsTable.job_id, desc(jobAssignmentsTable.assigned_at), desc(jobAssignmentsTable.id)),
    db.selectDistinctOn([jobStatusHistoryTable.job_id], {
      job_id: jobStatusHistoryTable.job_id, id: jobStatusHistoryTable.id, from_status: jobStatusHistoryTable.from_status,
      to_status: jobStatusHistoryTable.to_status, note: jobStatusHistoryTable.note, created_at: jobStatusHistoryTable.created_at,
    }).from(jobStatusHistoryTable).where(and(eq(jobStatusHistoryTable.tenant_id, tenantId), inArray(jobStatusHistoryTable.job_id, ids)))
      .orderBy(jobStatusHistoryTable.job_id, desc(jobStatusHistoryTable.created_at), desc(jobStatusHistoryTable.id)),
    quoteIds.length ? db.select({
      id: quotationsTable.id, ref: quotationsTable.ref, status: quotationsTable.status, approved_at: quotationsTable.approved_at,
    }).from(quotationsTable).where(and(eq(quotationsTable.tenant_id, tenantId), inArray(quotationsTable.id, quoteIds))) : [],
  ]);
  const assignmentMap = new Map(assignments.map(a => [a.job_id, a]));
  const historyMap = new Map(histories.map(h => [h.job_id, h]));
  const quoteMap = new Map(quotes.map(q => [q.id, q]));
  return new Map(jobs.map(job => {
    const assignment = assignmentMap.get(job.id);
    const dispatch = approvedDispatch(job, job.quotation_id ? quoteMap.get(job.quotation_id) : undefined, historyMap.get(job.id));
    const assignmentId = assignment?.id ?? job.id;
    return [job.id, {
      work_dispatched: !!dispatch,
      assignment_event: { id: `assigned:${assignmentId}`, at: assignment?.at ?? job.created_at },
      dispatch_event: dispatch ? { id: `approved:${dispatch.id}:${assignmentId}`, at: dispatch.created_at } : null,
    }];
  }));
}
