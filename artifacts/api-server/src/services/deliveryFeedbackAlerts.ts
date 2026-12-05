import { and, eq } from "drizzle-orm";
import { db, jobNotesTable, tenantSettingsTable } from "@workspace/db";
import { z } from "zod";
import { customerEmailId } from "./customerEmails.js";

export const feedbackAlertSettings = z.object({
  enabled: z.boolean(),
  threshold: z.number().int().min(1).max(5),
});
export const feedbackAlertRecord = z.object({
  rating: z.number().int().min(1).max(5),
  submittedAt: z.string().datetime(),
});
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Persist with the feedback transaction: both records commit, or neither does. */
export async function queueDeliveryFeedbackAlert(
  tx: Transaction, tenantId: string, jobId: string,
  feedback: z.infer<typeof feedbackAlertRecord>,
) {
  const [settings] = await tx.select({ notifications: tenantSettingsTable.notifications })
    .from(tenantSettingsTable).where(eq(tenantSettingsTable.tenant_id, tenantId)).limit(1);
  const config = feedbackAlertSettings.safeParse(
    (settings?.notifications as Record<string, unknown> | undefined)?.feedback_alert,
  );
  // Explicit opt-in only, evaluated when the customer submits. No retroactive alerts.
  if (!config.success || !config.data.enabled || feedback.rating > config.data.threshold) return;
  await tx.insert(jobNotesTable).values({
    id: customerEmailId(`delivery-feedback-alert:${tenantId}:${jobId}`),
    tenant_id: tenantId, job_id: jobId, type: "delivery_feedback_alert",
    note: JSON.stringify(feedback), media: [],
  }).onConflictDoNothing();
}
