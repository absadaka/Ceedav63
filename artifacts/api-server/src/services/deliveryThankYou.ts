import { sql } from "drizzle-orm";
import { db, customerMessagesTable } from "@workspace/db";
import { automatedMessagingEnabled } from "./outboundMessagingPolicy.js";
import { customerEmailId } from "./customerEmails.js";
import { customerEmailTemplate } from "./customerEmailTemplates.js";
import { createDeliveryFeedbackToken, deliveryFeedbackUrl } from "../lib/deliveryFeedback.js";

/** Called inside the signed delivery transaction: either both records commit, or neither does. */
export async function queueDeliveryThankYou(
  tx: Pick<Parameters<Parameters<typeof db.transaction>[0]>[0], "execute" | "insert">,
  jobId: string, tenantId: string, handoverAt: string,
) {
  if (!automatedMessagingEnabled()) return;
  const { rows } = await tx.execute<{
    client_id: string; email: string; client_name: string; shop_name: string; ref: string;
    vehicle_info: string; socials: Record<string, string | null>;
  }>(sql`
    SELECT j.client_id, c.email, c.name AS client_name, t.name AS shop_name, j.ref,
      concat_ws(' ', v.make, v.model, v.plate) AS vehicle_info,
      jsonb_build_object('Facebook', s.social_facebook, 'Instagram', s.social_instagram,
        'X', s.social_twitter, 'LinkedIn', s.social_linkedin,
        'TikTok', s.social_tiktok, 'YouTube', s.social_youtube) AS socials
    FROM jobs j
    JOIN tenants t ON t.id=j.tenant_id
    JOIN clients c ON c.id=j.client_id AND c.tenant_id=j.tenant_id AND c.deleted_at IS NULL
    LEFT JOIN vehicles v ON v.id=j.vehicle_id AND v.tenant_id=j.tenant_id
    LEFT JOIN tenant_settings s ON s.tenant_id=j.tenant_id
    WHERE j.id=${jobId} AND j.tenant_id=${tenantId} AND j.status='delivered'
      AND j.type IN ('service_job','express_job')
      AND t.deleted_at IS NULL AND t.status IN ('trial','active')
      AND c.email IS NOT NULL AND trim(c.email)<>''
      AND (s.notifications->'delivery_thank_you'->>'email') IS DISTINCT FROM 'false'
      AND EXISTS (SELECT 1 FROM job_notes n WHERE n.job_id=j.id AND n.tenant_id=j.tenant_id
        AND n.type='delivery_handover' AND n.note::jsonb->>'recordedAt'=${handoverAt})
    LIMIT 1`);
  const context = rows[0];
  if (!context) return;
  const message = customerEmailTemplate("delivery_thank_you", {
    shopName: context.shop_name, clientName: context.client_name || "Customer",
    reference: context.ref, vehicleInfo: context.vehicle_info,
    feedbackUrl: deliveryFeedbackUrl(createDeliveryFeedbackToken(jobId, tenantId, handoverAt)),
    socialLinks: context.socials,
  });
  await tx.insert(customerMessagesTable).values({
    id: customerEmailId(`delivery_thank_you:${tenantId}:${jobId}`),
    tenant_id: tenantId, client_id: context.client_id, channel: "email", direction: "outbound",
    event: "delivery_thank_you", to_address: context.email,
    subject: message.subject, body: message.html, status: "queued",
    related_type: "job", related_id: jobId,
    error: JSON.stringify({ customerEmail: 1, attempts: 0, nextAttemptAt: Date.now(), handoverAt }),
  }).onConflictDoNothing();
}
