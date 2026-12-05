import { pool } from "@workspace/db";
import { automatedMessagingEnabled } from "./outboundMessagingPolicy.js";
import { getCustomerEmailContext, isCurrentCustomerEmail, customerEmailId, type queueCustomerEmail } from "./customerEmails.js";
import { sendBirdWhatsApp } from "./birdClient.js";
import { buildCustomerWhatsApp, type WhatsAppTemplate } from "./customerWhatsAppTemplates.js";
import type { CustomerEmailEvent } from "./customerEmailTemplates.js";
import { logger } from "../lib/logger.js";

type Context = NonNullable<Awaited<ReturnType<typeof getCustomerEmailContext>>>;
export function whatsAppRecipient(context: Context): string | undefined {
  const value = (context.whatsapp?.trim() || context.phone?.trim() || "").replace(/^whatsapp:/i, "").replace(/[\s()-]/g, "");
  const number = value.startsWith("00") ? `+${value.slice(2)}`
    : /^05\d{8}$/.test(value) ? `+971${value.slice(1)}`
    : /^5\d{8}$/.test(value) ? `+971${value}`
    : value.startsWith("+") ? value : `+${value}`;
  return /^\+[1-9]\d{7,14}$/.test(number) ? number : undefined;
}
export function whatsAppEnabled(context: Context, event: CustomerEmailEvent): boolean {
  return context.whatsapp_enabled === true && context.notifications?.[event]?.whatsapp !== false;
}
interface Metadata {
  customerWhatsApp: 1; attempts: number; nextAttemptAt: number; scheduledAt?: string;
  template: WhatsAppTemplate; failure?: string;
}
export async function queueCustomerWhatsApp(input: Parameters<typeof queueCustomerEmail>[0]): Promise<boolean> {
  if (input.event === "delivery_thank_you") return false; // This event is email-only.
  if (!automatedMessagingEnabled()) return false;
  const context = await getCustomerEmailContext(input.kind, input.id, input.tenantId);
  if (!context || !whatsAppEnabled(context, input.event)) return false;
  const to = whatsAppRecipient(context), scheduledAt = context.scheduled_at?.toISOString();
  if (!to || !isCurrentCustomerEmail(input.event, context, scheduledAt)) return false;
  const message = buildCustomerWhatsApp(input.event, {
    shopName: context.shop_name, clientName: context.client_name || "Customer",
    reference: context.ref, scheduledAt, previousScheduledAt: input.previousScheduledAt,
    vehicleInfo: context.vehicle_info, reason: context.cancellation_note,
  });
  const metadata: Metadata = { customerWhatsApp: 1, attempts: 0, nextAttemptAt: Date.now(), scheduledAt, template: message.template };
  const id = customerEmailId(`whatsapp:${input.event}:${input.tenantId}:${input.id}:${input.version}`);
  const result = await pool.query(`INSERT INTO customer_messages
    (id,tenant_id,client_id,channel,direction,event,to_address,body,status,related_type,related_id,error)
    VALUES ($1,$2,$3,'whatsapp','outbound',$4,$5,$6,'queued',$7,$8,$9)
    ON CONFLICT(id) DO NOTHING`, [
    id,input.tenantId,context.client_id,input.event,to,message.body,input.kind,input.id,JSON.stringify(metadata),
  ]);
  return result.rowCount === 1;
}
let draining: Promise<void> | undefined;
export function drainCustomerWhatsApp(): Promise<void> {
  if (!automatedMessagingEnabled() || !process.env.BIRD_ACCESS_KEY || !process.env.BIRD_WHATSAPP_SENDER) return Promise.resolve();
  return draining ??= deliver().finally(() => { draining = undefined; });
}
async function deliver(): Promise<void> {
  const { rows } = await pool.query<{
    id: string; tenant_id: string; related_type: "booking" | "job"; related_id: string;
    event: CustomerEmailEvent; to_address: string; body: string; error: string;
  }>(`UPDATE customer_messages SET status='sending',
    error=jsonb_set(jsonb_set(error::jsonb,'{attempts}',to_jsonb((error::jsonb->>'attempts')::int+1)),
      '{nextAttemptAt}',to_jsonb($1::bigint))::text
    WHERE id IN (SELECT id FROM customer_messages WHERE channel='whatsapp'
      AND status IN ('queued','retrying','sending','awaiting_template')
      AND (CASE WHEN error LIKE '%"customerWhatsApp":1%' OR error LIKE '%"customerWhatsApp": 1%'
        THEN (error::jsonb->>'nextAttemptAt')::bigint ELSE NULL END)<=$2
      ORDER BY created_at LIMIT 10 FOR UPDATE SKIP LOCKED) RETURNING *`, [Date.now()+300_000,Date.now()]);
  await Promise.all(rows.map(async (row) => {
    const meta = JSON.parse(row.error) as Metadata;
    try {
      const context = await getCustomerEmailContext(row.related_type,row.related_id,row.tenant_id);
      if (!context || !whatsAppEnabled(context,row.event) || whatsAppRecipient(context)!==row.to_address
        || !isCurrentCustomerEmail(row.event,context,meta.scheduledAt)) {
        await pool.query("UPDATE customer_messages SET status='skipped',error='Event superseded or WhatsApp disabled' WHERE id=$1 AND error=$2",[row.id,row.error]);
        return;
      }
      const message = await sendBirdWhatsApp(row.to_address,row.body,{ template: meta.template, idempotencyKey: row.id });
      await pool.query("UPDATE customer_messages SET status='sent',provider_message_id=$3,error=NULL WHERE id=$1 AND error=$2",[row.id,row.error,message.id]);
    } catch (error) {
      const awaiting = String(error).includes("whatsapp_template_not_approved");
      if (awaiting) meta.attempts = 0;
      meta.failure = awaiting ? "WhatsApp template needs approval in Bird" : "WhatsApp delivery failed";
      meta.nextAttemptAt = Date.now() + (awaiting ? 3_600_000 : Math.min(3_600_000,30_000*2**(Math.min(meta.attempts,7)-1)));
      await pool.query("UPDATE customer_messages SET status=$3,error=$4 WHERE id=$1 AND error=$2", [
        row.id,row.error,awaiting ? "awaiting_template" : meta.attempts>=6 ? "failed" : "retrying",JSON.stringify(meta),
      ]);
      logger.warn({messageId:row.id,awaitingTemplate:awaiting},"Customer WhatsApp delivery deferred");
    }
  }));
}
export async function queueWhatsAppReminders(now = new Date()): Promise<void> {
  if (!automatedMessagingEnabled()) return;
  const { rows } = await pool.query<{id:string;tenant_id:string;scheduled_at:Date}>(`
    SELECT b.id,b.tenant_id,b.scheduled_at FROM bookings b
    JOIN clients c ON c.id=b.client_id AND c.tenant_id=b.tenant_id AND c.deleted_at IS NULL
    JOIN tenants t ON t.id=b.tenant_id AND t.deleted_at IS NULL AND t.status IN ('trial','active')
    LEFT JOIN tenant_settings s ON s.tenant_id=b.tenant_id
    CROSS JOIN LATERAL (SELECT md5('ceeda-customer-email:whatsapp:reminder:'||b.tenant_id::text||':'||b.id::text||':'||
      to_char(b.scheduled_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) AS hash) k
    WHERE b.status='confirmed' AND b.deleted_at IS NULL AND b.scheduled_at>$1 AND b.scheduled_at<=$2
      AND coalesce(nullif(trim(c.whatsapp),''),nullif(trim(c.phone),'')) IS NOT NULL
      AND (s.notifications->'reminder'->>'whatsapp') IS DISTINCT FROM 'false'
      AND EXISTS(SELECT 1 FROM integrations i WHERE i.tenant_id=b.tenant_id AND i.type='whatsapp' AND i.enabled=true)
      AND NOT EXISTS(SELECT 1 FROM customer_messages m WHERE m.id=
        (substr(k.hash,1,8)||'-'||substr(k.hash,9,4)||'-8'||substr(k.hash,14,3)||'-a'||substr(k.hash,18,3)||'-'||substr(k.hash,21,12))::uuid)
    ORDER BY b.scheduled_at LIMIT 100`,[now,new Date(now.getTime()+86_400_000)]);
  for (const booking of rows) await queueCustomerWhatsApp({
    event:"reminder",kind:"booking",id:booking.id,tenantId:booking.tenant_id,version:booking.scheduled_at.toISOString(),
  });
}