import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { db, jobsTable, jobStatusHistoryTable, jobTimeLogsTable } from "@workspace/db";
import { OverrideJobInspectionBody } from "@workspace/api-zod";
import type { AuthRequest } from "../middleware/requireTenant";
import { closeTimeLog, isInspectionLog } from "../lib/workTimer";
import { hasManualInspection, INSPECTION_OVERRIDE_PREFIX } from "../lib/inspectionWorkflow";
import { JobTransitionBlocked } from "../lib/jobTransitionPolicy";

const router = Router();
router.post("/:id/inspection/override", async (req: AuthRequest, res) => {
  const actor = req.user;
  if (!actor) { res.status(401).json({ error: "Sign in to continue" }); return; }
  if (!["owner", "admin"].includes(actor.role)) { res.status(403).json({ error: "Only an Admin or Owner can force inspection." }); return; }
  const parsed = OverrideJobInspectionBody.safeParse(req.body);
  if (!parsed.success || parsed.data.confirmed !== true || !parsed.data.reason.trim() || !/^[0-9a-f-]{36}$/i.test(String(req.params.id))) {
    res.status(400).json({ error: "Confirm Force Inspection and provide a reason." }); return;
  }
  try {
    const result = await db.transaction(async tx => {
      const [job] = await tx.select().from(jobsTable).where(and(
        eq(jobsTable.id, String(req.params.id)), eq(jobsTable.tenant_id, actor.tenantId),
      )).for("update");
      if (!job) throw new JobTransitionBlocked("Job not found.", "job_not_found", 404);
      if (job.type !== "service_job" || job.status !== "on_hold" || !job.technician_id)
        throw new JobTransitionBlocked("Force Inspection is only available for assigned Job Cards in Inspection.", "inspection_override_unavailable");
      if (await hasManualInspection(tx, job)) return { job, reused: true };
      const logs = await tx.select().from(jobTimeLogsTable).where(and(
        eq(jobTimeLogsTable.job_id, job.id), eq(jobTimeLogsTable.tenant_id, job.tenant_id),
      ));
      const now = new Date();
      for (const log of logs) if (!log.ended_at && isInspectionLog(log)) await closeTimeLog(tx, log, now);
      await tx.insert(jobStatusHistoryTable).values({
        job_id: job.id, tenant_id: job.tenant_id, from_status: "on_hold", to_status: "on_hold",
        note: `${INSPECTION_OVERRIDE_PREFIX}${actor.name}: ${parsed.data.reason.trim()}`, changed_by: actor.id,
      });
      return { job, reused: false };
    });
    res.json(result);
  } catch (error) {
    if (error instanceof JobTransitionBlocked) { res.status(error.status).json({ error: error.message, code: error.code }); return; }
    req.log.error({ err: error }, "Could not force inspection");
    res.status(500).json({ error: "Unable to force inspection. Please try again." });
  }
});
export default router;
