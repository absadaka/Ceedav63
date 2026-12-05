import { Router, type Response } from "express";
import { and, count, desc, eq, inArray } from "drizzle-orm";
import { db, jobsTable, jobNotesTable } from "@workspace/db";
import { ListDeliveryFeedbackAlertsResponse, ReadDeliveryFeedbackAlertParams, ReadDeliveryFeedbackAlertBody } from "@workspace/api-zod";
import type { AuthRequest } from "../middleware/requireTenant.js";
import { feedbackAlertRecord } from "../services/deliveryFeedbackAlerts.js";

const router = Router();
function managerTenant(req: AuthRequest, res: Response) {
  if (!req.user || !["owner", "admin"].includes(req.user.role)) {
    res.status(403).json({ error: "Manager access required." }); return null;
  }
  // Authenticated membership, never a tenant ID supplied in the request.
  return req.user.tenantId;
}
router.get("/delivery-feedback-alerts", async (req: AuthRequest, res): Promise<void> => {
  res.set("Cache-Control", "no-store");
  const tenantId = managerTenant(req, res);
  if (!tenantId) return;
  const scope = and(eq(jobNotesTable.tenant_id, tenantId), eq(jobNotesTable.type, "delivery_feedback_alert"));
  const [total] = await db.select({ value: count() }).from(jobNotesTable).where(scope);
  const rows = await db.select({
    id: jobNotesTable.id, jobId: jobsTable.id, jobRef: jobsTable.ref,
    jobType: jobsTable.type, note: jobNotesTable.note,
  }).from(jobNotesTable).innerJoin(jobsTable, and(
    eq(jobsTable.id, jobNotesTable.job_id), eq(jobsTable.tenant_id, tenantId),
  )).where(scope).orderBy(desc(jobNotesTable.created_at)).limit(50);
  res.json(ListDeliveryFeedbackAlertsResponse.parse({
    unread: total.value,
    alerts: rows.map(({ note, ...row }) => {
      const feedback = feedbackAlertRecord.parse(JSON.parse(note));
      return { ...row, ...feedback, submittedAt: new Date(feedback.submittedAt) };
    }),
  }));
});
router.patch("/delivery-feedback-alerts/:id/read", async (req: AuthRequest, res): Promise<void> => {
  const tenantId = managerTenant(req, res);
  if (!tenantId) return;
  const params = ReadDeliveryFeedbackAlertParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: "Invalid alert ID" }); return; }
  if (!ReadDeliveryFeedbackAlertBody.safeParse(req.body).success) {
    res.status(400).json({ error: "Workshop required" }); return;
  }
  const [row] = await db.update(jobNotesTable).set({ type: "delivery_feedback_alert_read" })
    .where(and(eq(jobNotesTable.id, params.data.id), eq(jobNotesTable.tenant_id, tenantId),
      inArray(jobNotesTable.type, ["delivery_feedback_alert", "delivery_feedback_alert_read"]))).returning({ id: jobNotesTable.id });
  if (!row) { res.status(404).json({ error: "Alert not found" }); return; }
  res.json({ ok: true });
});
export default router;
