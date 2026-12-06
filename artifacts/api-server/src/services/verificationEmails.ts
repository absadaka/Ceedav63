import { createHash, createHmac, randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, usersTable, emailVerificationTokensTable, verificationEmailDeliveriesTable } from "@workspace/db";
import { authSiteUrl } from "../lib/authLinks.js";
import { logger } from "../lib/logger.js";
import { emailVerificationEmailHtml, getTenantEmailConfig, sendEmail } from "./email.js";
import { automatedMessagingEnabled, outboundMessagingEnabled } from "./outboundMessagingPolicy.js";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const environment = () => process.env.REPLIT_DEPLOYMENT === "1" ? "production" : "development";
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

// A random, public nonce plus a domain-separated server secret allows retries to
// reconstruct the SAME link without storing a bearer token in the outbox.
function verificationToken(id: string): string {
  const key = process.env.SESSION_SECRET;
  if (!key) throw new Error("SESSION_SECRET is required for verification email delivery");
  return createHmac("sha256", key).update(`verification-email:v1:${id}`).digest("hex");
}

export async function queueVerificationEmail(
  tx: Transaction,
  userId: string, recipient: string, userName: string,
  tenantId: string | null, tenantName: string | null, tenantSlug: string | null,
): Promise<void> {
  // All issuers and the worker lock the user first, so resend cannot rotate a
  // token while an older queued message is being sent.
  const [user] = await tx.select().from(usersTable).where(eq(usersTable.id, userId)).for("update");
  if (!user || user.email_verified || user.deleted_at || !user.is_active || user.email !== recipient) return;
  await tx.delete(emailVerificationTokensTable).where(and(
    eq(emailVerificationTokensTable.user_id, userId), isNull(emailVerificationTokensTable.used_at),
  ));
  const id = randomUUID();
  await tx.insert(emailVerificationTokensTable).values({
    id, user_id: userId, token_hash: digest(verificationToken(id)),
    expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });
  await tx.insert(verificationEmailDeliveriesTable).values({
    id, user_id: userId, environment: environment(), recipient, user_name: userName,
    tenant_id: tenantId, shop_name: tenantName ?? "ceeda",
    verify_base_url: `${authSiteUrl()}/${encodeURIComponent(tenantSlug ?? "")}/verify-email`,
  });
}

/** Explicit resend has the same generic HTTP response; only durable storage is awaited. */
export async function sendEmailVerification(
  userId: string, recipient: string, userName: string,
  tenantId: string | null, tenantName: string | null, tenantSlug: string | null,
): Promise<void> {
  await db.transaction(tx => queueVerificationEmail(tx, userId, recipient, userName, tenantId, tenantName, tenantSlug));
  kickVerificationEmailDelivery(userId);
}

type Sender = typeof sendEmail;
/** Lock ownership is transactional: a killed process automatically releases work.
 * Provider idempotency covers a crash after acceptance but before database commit.
 * Retry lifetime is at most 24h, within the provider's idempotency window.
 */
export async function drainVerificationEmails(
  userId?: string, sender: Sender = sendEmail, batchSize = 10,
): Promise<void> {
  if (!outboundMessagingEnabled()) return;
  for (let i = 0; i < batchSize; i++) {
    const processed = await db.transaction(async tx => {
      const selected = await tx.execute(sql`
        SELECT u.id FROM users u
        WHERE (${userId ?? null}::uuid IS NULL OR u.id = ${userId ?? null}::uuid)
          AND EXISTS (SELECT 1 FROM verification_email_deliveries q
            WHERE q.user_id = u.id AND q.environment = ${environment()}
              AND q.status = 'pending' AND q.next_attempt_at <= now())
        ORDER BY u.id LIMIT 1 FOR UPDATE OF u SKIP LOCKED
      `);
      if (!selected.rows.length) return false;
      const id = selected.rows[0].id as string;
      const [user] = await tx.select().from(usersTable).where(eq(usersTable.id, id));
      const [job] = await tx.select().from(verificationEmailDeliveriesTable).where(and(
        eq(verificationEmailDeliveriesTable.user_id, id),
        eq(verificationEmailDeliveriesTable.environment, environment()),
        eq(verificationEmailDeliveriesTable.status, "pending"),
        sql`${verificationEmailDeliveriesTable.next_attempt_at} <= now()`,
      )).limit(1).for("update");
      if (!job) return false;
      const [token] = await tx.select().from(emailVerificationTokensTable)
        .where(eq(emailVerificationTokensTable.id, job.id)).for("update");
      const rawToken = verificationToken(job.id);
      let status: "cancelled" | "expired" | null = null;
      if (!token || token.used_at || !user || user.email_verified || user.deleted_at ||
          !user.is_active || user.email !== job.recipient || token.token_hash !== digest(rawToken)) status = "cancelled";
      else if (token.expires_at.getTime() <= Date.now()) status = "expired";
      if (status) {
        await tx.update(verificationEmailDeliveriesTable).set({ status })
          .where(eq(verificationEmailDeliveriesTable.id, job.id));
        return true;
      }
      const attempts = job.attempts + 1;
      try {
        // Reuse this transaction's connection. A nested global-db lookup in
        // sendEmail would deadlock when parallel workers fill the small pool.
        const tenantEmailConfig = job.tenant_id ? await getTenantEmailConfig(job.tenant_id, tx) : {};
        const result = await sender({
          to: job.recipient, subject: `Verify your email for ${job.shop_name}`,
          html: emailVerificationEmailHtml({
            shopName: job.shop_name, userName: job.user_name,
            verifyUrl: `${job.verify_base_url}?token=${rawToken}`,
          }),
          tenantId: job.tenant_id ?? "platform", shopName: job.shop_name,
          idempotencyKey: `verification-email/${job.id}`,
          sensitive: true, deliveryTimeoutMs: 15_000,
          tenantEmailConfig,
        });
        if (!result.success) throw new Error("provider_not_accepted");
        await tx.update(verificationEmailDeliveriesTable).set({
          status: "sent", attempts, sent_at: new Date(), last_error: null,
        }).where(eq(verificationEmailDeliveriesTable.id, job.id));
      } catch {
        // Never persist provider error text: it may contain an address or link.
        await tx.update(verificationEmailDeliveriesTable).set({
          attempts, last_error: "delivery_failed",
          next_attempt_at: new Date(Date.now() + Math.min(3600, 15 * 2 ** Math.min(attempts, 8)) * 1000),
        }).where(eq(verificationEmailDeliveriesTable.id, job.id));
        logger.warn({ deliveryId: job.id, attempts }, "Verification email deferred for retry");
      }
      return true;
    });
    if (!processed) break;
  }
}

export function kickVerificationEmailDelivery(userId: string): void {
  void drainVerificationEmails(userId).catch(() =>
    logger.warn("Verification email delivery interrupted; durable work will retry"));
}

export function startVerificationEmailWorker(): void {
  // Preview requests may explicitly opt in, but preview must never run automation.
  if (!automatedMessagingEnabled()) return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await drainVerificationEmails(); }
    catch { logger.warn("Verification email queue unavailable; will retry"); }
    finally { running = false; }
  };
  void tick();
  setInterval(() => { void tick(); }, 15_000).unref();
}
