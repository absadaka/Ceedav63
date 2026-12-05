import { automatedMessagingEnabled } from "./outboundMessagingPolicy.js";
import { createHash } from "node:crypto";
import { pool } from "@workspace/db";
import { sendEmail } from "./email.js";
import { logger } from "../lib/logger.js";
import { customerEmailTemplate, type CustomerEmailEvent } from "./customerEmailTemplates.js";
import { queueCustomerWhatsApp, drainCustomerWhatsApp, queueWhatsAppReminders } from "./customerWhatsApp.js";

interface EmailMetadata {
  customerEmail: 1;
  attempts: number;
  nextAttemptAt: number;
  scheduledAt?: string;
  previousScheduledAt?: string;
  failure?: string;
  handoverAt?: string;
}
interface EmailContext {
  id: string; tenant_id: string; client_id: string | null; client_name: string | null;
  email: string | null; shop_name: string; ref: string; scheduled_at?: Date;
  phone?: string | null; whatsapp?: string | null; whatsapp_enabled?: boolean;
  status: string; vehicle_info: string | null; cancellation_note?: string | null;
  handover_at?: string | null;
  notifications: Record<string, { email?: boolean; whatsapp?: boolean }> | null;
}
const EVENTS: CustomerEmailEvent[] = ["booking_received", "booking_rescheduled", "booking_cancelled", "reminder", "vehicle_ready", "delivery_thank_you"];

/** Stable IDs let the existing customer-message primary key deduplicate events. */
export function customerEmailId(eventKey: string): string {
  // MD5 is used only as a deterministic database identifier, never for security.
  const hex = createHash("md5").update(`ceeda-customer-email:${eventKey}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function customerEmailEnabled(notifications: EmailContext["notifications"], event: CustomerEmailEvent): boolean {
  return notifications?.[event]?.email !== false;
}

export function isCurrentCustomerEmail(event: CustomerEmailEvent, context: Pick<EmailContext, "status" | "scheduled_at">, scheduledAt?: string, now = new Date()): boolean {
  if (event === "delivery_thank_you") return context.status === "delivered";
  if (event === "vehicle_ready") return ["completed", "invoiced", "paid"].includes(context.status);
  if (event === "booking_cancelled") return context.status === "cancelled";
  if (event === "booking_received") return context.status === "pending";
  if (!["pending", "confirmed"].includes(context.status)) return false;
  if (event === "reminder" && context.status !== "confirmed") return false;
  if ((event === "reminder" || event === "booking_rescheduled") && context.scheduled_at?.toISOString() !== scheduledAt) return false;
  return event !== "reminder" || (context.scheduled_at !== undefined && context.scheduled_at > now);
}

export async function getCustomerEmailContext(kind: "booking" | "job", id: string, tenantId: string): Promise<EmailContext | undefined> {
  // The identifiers below are selected from a closed allowlist, never request input.
  const table = kind === "booking" ? "bookings" : "jobs";
  const scheduled = kind === "booking" ? ", x.scheduled_at, x.cancellation_note" : `, (
    SELECT n.note::jsonb->>'recordedAt' FROM job_notes n
    WHERE n.job_id=x.id AND n.tenant_id=x.tenant_id AND n.type='delivery_handover'
    ORDER BY n.created_at DESC LIMIT 1) AS handover_at`;
  const undeleted = kind === "booking" ? "AND x.deleted_at IS NULL" : "";
  const { rows } = await pool.query<EmailContext>(`
    SELECT x.id, x.tenant_id, x.client_id, x.ref, x.status,
      t.name AS shop_name, c.name AS client_name, c.email, c.phone, c.whatsapp, s.notifications,
      EXISTS(SELECT 1 FROM integrations i WHERE i.tenant_id=x.tenant_id AND i.type='whatsapp' AND i.enabled=true) AS whatsapp_enabled,
      concat_ws(' ', v.make, v.model, v.plate) AS vehicle_info ${scheduled}
    FROM ${table} x
    JOIN tenants t ON t.id = x.tenant_id
    JOIN clients c ON c.id = x.client_id AND c.tenant_id = x.tenant_id AND c.deleted_at IS NULL
    LEFT JOIN vehicles v ON v.id = x.vehicle_id AND v.tenant_id = x.tenant_id
    LEFT JOIN tenant_settings s ON s.tenant_id = x.tenant_id
    WHERE x.id = $1 AND x.tenant_id = $2 ${undeleted}
      AND t.deleted_at IS NULL AND t.status IN ('trial','active')
    LIMIT 1`, [id, tenantId]);
  return rows[0];
}

export async function queueCustomerEmail(input: {
  event: CustomerEmailEvent; kind: "booking" | "job"; id: string; tenantId: string;
  version: string; previousScheduledAt?: string;
}): Promise<boolean> {
  // Signed delivery uses its transaction-bound outbox writer, never this generic path.
  if (input.event === "delivery_thank_you") return false;
  if (!automatedMessagingEnabled()) return false;
  const context = await getCustomerEmailContext(input.kind, input.id, input.tenantId);
  if (!context?.email || !customerEmailEnabled(context.notifications, input.event)) return false;
  const scheduledAt = context.scheduled_at?.toISOString();
  if (!isCurrentCustomerEmail(input.event, context, scheduledAt)) return false;
  const message = customerEmailTemplate(input.event, {
    shopName: context.shop_name, clientName: context.client_name || "Customer",
    reference: context.ref, vehicleInfo: context.vehicle_info || undefined,
    scheduledAt, previousScheduledAt: input.previousScheduledAt,
    reason: input.event === "booking_cancelled" ? context.cancellation_note : undefined,
  });
  const metadata: EmailMetadata = {
    customerEmail: 1, attempts: 0, nextAttemptAt: Date.now(),
    scheduledAt, previousScheduledAt: input.previousScheduledAt,
  };
  const id = customerEmailId(`${input.event}:${input.tenantId}:${input.id}:${input.version}`);
  const result = await pool.query(`
    INSERT INTO customer_messages
      (id, tenant_id, client_id, channel, direction, event, to_address, subject, body, status, related_type, related_id, error)
    VALUES ($1,$2,$3,'email','outbound',$4,$5,$6,$7,'queued',$8,$9,$10)
    ON CONFLICT (id) DO NOTHING`, [
    id, input.tenantId, context.client_id, input.event, context.email,
    message.subject, message.html, input.kind, input.id, JSON.stringify(metadata),
  ]);
  return result.rowCount === 1;
}

/** An email failure must not turn an already-saved booking/job into a failed save. */
export async function notifyCustomerEvent(input: Parameters<typeof queueCustomerEmail>[0]): Promise<void> {
  await Promise.allSettled([
    (async () => {
      try { await queueCustomerEmail(input); await drainCustomerEmails(); }
      catch { logger.error({ event: input.event, relatedId: input.id }, "Customer email notification interrupted; queued messages will retry"); }
    })(),
    (async () => {
      try { await queueCustomerWhatsApp(input); await drainCustomerWhatsApp(); }
      catch { logger.error({ event: input.event, relatedId: input.id }, "Customer WhatsApp notification interrupted; queued messages will retry"); }
    })(),
  ]);
}

interface QueuedEmail {
  id: string; tenant_id: string; event: CustomerEmailEvent; to_address: string;
  subject: string; body: string; related_type: "booking" | "job"; related_id: string; error: string;
}
let draining: Promise<void> | undefined;
export function drainCustomerEmails(): Promise<void> {
  // The shared external database must never cause preview workers to email real customers.
  if (!automatedMessagingEnabled()) return Promise.resolve();
  // Keep messages queued, without exhausting retries, while the sender is unconfigured.
  if (!process.env.RESEND_API_KEY) return Promise.resolve();
  if (draining) return draining;
  draining = deliverBatch().finally(() => { draining = undefined; });
  return draining;
}

async function deliverBatch(): Promise<void> {
  const now = Date.now();
  const { rows } = await pool.query<QueuedEmail>(`
    UPDATE customer_messages SET status = 'sending',
      error = jsonb_set(jsonb_set(error::jsonb, '{attempts}',
        to_jsonb((error::jsonb->>'attempts')::int + 1)),
        '{nextAttemptAt}', to_jsonb($1::bigint))::text
    WHERE id IN (
      SELECT id FROM customer_messages
      WHERE channel = 'email' AND event = ANY($2::text[])
        AND status IN ('queued','retrying','sending')
        AND (CASE WHEN error LIKE '%"customerEmail": 1%' OR error LIKE '%"customerEmail":1%'
          THEN (error::jsonb->>'nextAttemptAt')::bigint ELSE NULL END) <= $3
      ORDER BY created_at LIMIT 10 FOR UPDATE SKIP LOCKED
    ) RETURNING *`, [now + 5 * 60_000, EVENTS, now]);
  await Promise.all(rows.map(async (row) => {
    const metadata = JSON.parse(row.error) as EmailMetadata;
    try {
      const context = await getCustomerEmailContext(row.related_type, row.related_id, row.tenant_id);
      if (!context || context.email !== row.to_address
        || !customerEmailEnabled(context.notifications, row.event)
        || (row.event === "delivery_thank_you" && (!metadata.handoverAt || context.handover_at !== metadata.handoverAt))
        || !isCurrentCustomerEmail(row.event, context, metadata.scheduledAt)) {
        await pool.query("UPDATE customer_messages SET status='skipped', error='Event superseded or email disabled' WHERE id=$1 AND error=$2", [row.id, row.error]);
        return;
      }
      const result = await sendEmail({
        to: row.to_address, subject: row.subject, html: row.body,
        tenantId: row.tenant_id, shopName: context.shop_name, idempotencyKey: row.id,
      });
      if (!result.success) {
        metadata.failure = result.reason === "no_api_key" ? "Email sender is not configured" : "Email provider rejected delivery";
        metadata.nextAttemptAt = Date.now() + Math.min(3_600_000, 30_000 * 2 ** (metadata.attempts - 1));
        await pool.query("UPDATE customer_messages SET status=$3, error=$4 WHERE id=$1 AND error=$2", [
          row.id, row.error, metadata.attempts >= 6 ? "failed" : "retrying", JSON.stringify(metadata),
        ]);
        logger.warn({ messageId: row.id, attempts: metadata.attempts }, "Customer email delivery deferred");
        return;
      }
      await pool.query("UPDATE customer_messages SET status='sent', provider_message_id=$3, error=NULL WHERE id=$1 AND error=$2", [row.id, row.error, result.id]);
    } catch {
      // Keep the lease: recovery can safely retry with the same provider idempotency key.
      logger.warn({ messageId: row.id }, "Customer email delivery interrupted; lease will expire");
    }
  }));
}

export async function queueAppointmentReminders(now = new Date()): Promise<void> {
  const { rows } = await pool.query<{ id: string; tenant_id: string; scheduled_at: Date }>(`
    SELECT b.id, b.tenant_id, b.scheduled_at FROM bookings b
    JOIN clients c ON c.id=b.client_id AND c.tenant_id=b.tenant_id AND c.deleted_at IS NULL
    JOIN tenants t ON t.id=b.tenant_id AND t.deleted_at IS NULL AND t.status IN ('trial','active')
    LEFT JOIN tenant_settings s ON s.tenant_id=b.tenant_id
    CROSS JOIN LATERAL (
      SELECT md5('ceeda-customer-email:reminder:' || b.tenant_id::text || ':' || b.id::text || ':' ||
        to_char(b.scheduled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) AS hash
    ) k
    WHERE b.status = 'confirmed' AND b.deleted_at IS NULL
      AND c.email IS NOT NULL AND trim(c.email) <> ''
      AND (s.notifications->'reminder'->>'email') IS DISTINCT FROM 'false'
      AND b.scheduled_at > $1
      AND b.scheduled_at <= $2
      AND NOT EXISTS (
        SELECT 1 FROM customer_messages m WHERE m.id =
          (substr(k.hash,1,8) || '-' || substr(k.hash,9,4) || '-8' || substr(k.hash,14,3) ||
            '-a' || substr(k.hash,18,3) || '-' || substr(k.hash,21,12))::uuid
      )
    ORDER BY b.scheduled_at LIMIT 100`, [now, new Date(now.getTime() + 24 * 60 * 60_000)]);
  for (const booking of rows) {
    await queueCustomerEmail({
      event: "reminder", kind: "booking", id: booking.id, tenantId: booking.tenant_id,
      version: booking.scheduled_at.toISOString(),
    });
  }
}

let ticking = false;
export async function runCustomerEmailTick(options: { throwOnError?: boolean } = {}): Promise<void> {
  if (!automatedMessagingEnabled() || ticking) return;
  ticking = true;
  try {
    await queueAppointmentReminders();
    await drainCustomerEmails();
    await queueWhatsAppReminders();
    await drainCustomerWhatsApp();
  } catch (error) {
    logger.error("Customer email reminder scan failed; next scan will retry");
    if (options.throwOnError) throw error;
  } finally { ticking = false; }
}

export function startCustomerEmailWorker(): void {
  if (!automatedMessagingEnabled()) return;
  void runCustomerEmailTick();
  setInterval(() => { void runCustomerEmailTick(); }, 60_000).unref();
}