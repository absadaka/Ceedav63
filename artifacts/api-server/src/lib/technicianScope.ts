import { and, eq, exists, inArray, isNull, or, sql } from "drizzle-orm";
import { db, jobsTable, jobAssignmentsTable, jobStatusHistoryTable } from "@workspace/db";
import { TECHNICIAN_STATUSES } from "./technicianPolicy.js";

export function assignedTo(tenantId: string, userId: string) {
  return or(eq(jobsTable.technician_id, userId), exists(db.select({one:sql`1`}).from(jobAssignmentsTable).where(and(
    eq(jobAssignmentsTable.job_id,jobsTable.id),eq(jobAssignmentsTable.tenant_id,tenantId),
    eq(jobAssignmentsTable.technician_id,userId),isNull(jobAssignmentsTable.released_at),
  ))));
}
export function completedBy(tenantId: string, userId: string) {
  return exists(db.select({one:sql`1`}).from(jobStatusHistoryTable).where(and(
    eq(jobStatusHistoryTable.job_id,jobsTable.id),eq(jobStatusHistoryTable.tenant_id,tenantId),
    eq(jobStatusHistoryTable.changed_by,userId),eq(jobStatusHistoryTable.to_status,"completed"),
  )));
}
export function activeTechnicianStage() {
  return or(inArray(jobsTable.status,[...TECHNICIAN_STATUSES]),
    and(eq(jobsTable.type,"quick_repair"),inArray(jobsTable.status,["new","waiting"])));
}
