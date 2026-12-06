import { and, eq, desc } from "drizzle-orm";
import { jobStatusHistoryTable } from "@workspace/db";
import { QuotationRevisionError } from "../services/quotationRevision";
import { isInspectionLog } from "./workTimer";

export const INSPECTION_OVERRIDE_PREFIX = "Force Inspection by ";
type History = { from_status?: string | null; to_status: string; note?: string | null; created_at: Date | string };

export function manualInspectionActive(history: History[]) {
  const recent = [...history].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  for (const entry of recent) {
    if (entry.to_status !== "on_hold") return false;
    if (entry.from_status !== entry.to_status) return false;
    if (entry.note?.startsWith(INSPECTION_OVERRIDE_PREFIX)) return true;
  }
  return false;
}

export async function hasManualInspection(tx: any, job: { id: string; tenant_id: string }) {
  const history = await tx.select().from(jobStatusHistoryTable).where(and(
    eq(jobStatusHistoryTable.job_id, job.id), eq(jobStatusHistoryTable.tenant_id, job.tenant_id),
  )).orderBy(desc(jobStatusHistoryTable.created_at), desc(jobStatusHistoryTable.id));
  return manualInspectionActive(history);
}

export async function requireManualInspection(tx: any, job: any) {
  if (job.type !== "service_job" || job.status !== "on_hold") return;
  if (!await hasManualInspection(tx, job)) throw new QuotationRevisionError(
    "Wait for the technician to submit the inspection, or ask an Admin or Owner to use Force Inspection.",
    409);
}

export function inspectionWorkflow(job: { type?: string | null; status: string }, history: History[], logs: { ended_at?: unknown; notes?: string | null }[]) {
  if (job.type !== "service_job") return null;
  if (job.status === "qc") return "submitted";
  if (job.status !== "on_hold") return null;
  if (manualInspectionActive(history)) return "manual";
  return logs.some(log => !log.ended_at && isInspectionLog(log)) ? "in_progress" : "awaiting_acceptance";
}
