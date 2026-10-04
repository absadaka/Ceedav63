import { randomUUID } from "node:crypto";
import { ReplitConnectors } from "@replit/connectors-sdk";
import { db, pool } from "@workspace/db";
import { sql } from "drizzle-orm";
import { logger } from "../lib/logger.js";
import { postSlackBotMessage, slackAlertTransport, validateSlackBotConfiguration } from "./slackBotTransport.js";

export const slackChannels = {
  visitor: "C0C6CRJUCKD",
  subscription: "C0C6H42V8CW",
  support: "C0C7DDM3ZAL",
  demo: "C0C6M11USBB",
  payment_success: "C0C6M11LWKB",
  payment_failed: "C0C6H42QP5L",
} as const;
export type AlertKind = keyof typeof slackChannels;
export type AlertFields = Record<string, string | number | null | undefined>;
export type AlertPayload = { title: string; fields: AlertFields; occurredAt: string; path?: string };
const connectors = new ReplitConnectors();
type AlertDatabase = Pick<typeof db, "execute">;

export function slackAlertsEnabled(): boolean {
  return process.env.NODE_ENV === "production"
    && process.env.SLACK_NOTIFICATIONS_ENABLED === "true";
}

export function slackAdminMention(): string {
  const userId = process.env.SLACK_ALERT_MENTION_USER_ID;
  if (!userId || !/^[UW][A-Z0-9]{8,}$/.test(userId)) {
    throw new Error("SLACK_ALERT_MENTION_USER_ID must be a valid Slack user ID");
  }
  return `<@${userId}>`;
}

export function productionOrigin(): string {
  const value = process.env.SLACK_PRODUCTION_URL;
  if (!value) throw new Error("SLACK_PRODUCTION_URL is required for production Slack notifications");
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("SLACK_PRODUCTION_URL must be an HTTPS origin");
  }
  return url.origin;
}

/** Keep credentials and card numbers out of customer-supplied fields. */
export function cleanAlertText(value: string | number): string {
  return String(value)
    .replace(/(?:bearer\s+)[\w.+/=-]+/gi, "Bearer [redacted]")
    .replace(/\b(password|passwd|secret|token|api[_ -]?key)\s*[:=]\s*\S+/gi, "$1=[redacted]")
    .replace(/\b(?:sk|pk)_(?:live|test)_[a-zA-Z0-9]+\b/g, "[redacted]")
    .replace(/\b(?:\d[ -]?){13,19}\b/g, "[redacted]")
    .slice(0, 450);
}

export function buildSlackMessage(kind: AlertKind, payload: AlertPayload, id: string = randomUUID()) {
  const mention = slackAdminMention();
  const title = cleanAlertText(payload.title).slice(0, 150);
  const details = Object.entries(payload.fields)
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .slice(0, 24)
    .map(([label, value]) => `${cleanAlertText(label)}: ${cleanAlertText(value!)}`);
  const time = new Date(payload.occurredAt);
  details.push(`Time (Dubai): ${Number.isNaN(time.getTime()) ? "Unknown" : time.toLocaleString("en-GB", { timeZone: "Asia/Dubai" })}`);
  const blocks: Record<string, unknown>[] = [
    { type: "header", text: { type: "plain_text", text: title, emoji: false } },
    // Only this trusted, configured user ID is interpreted as mention markup.
    { type: "section", text: { type: "mrkdwn", text: `Notify: ${mention}`, verbatim: true } },
  ];
  for (let i = 0; i < details.length; i += 5) {
    blocks.push({ type: "section", text: { type: "plain_text", text: details.slice(i, i + 5).join("\n"), emoji: false } });
  }
  if (payload.path?.startsWith("/") && !payload.path.startsWith("//")) {
    blocks.push({ type: "actions", elements: [{
      type: "button", text: { type: "plain_text", text: "Open in CEEDA", emoji: false },
      url: new URL(payload.path, productionOrigin()).href,
    }] });
  }
  const safeFallback = `${title}\n${details.join("\n")}`.replace(/[&<>]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
  return {
    channel: slackChannels[kind],
    text: `${mention}\n${safeFallback}`.slice(0, 3900),
    blocks, mrkdwn: true, parse: "none", unfurl_links: false, unfurl_media: false,
    client_msg_id: id,
  };
}

export async function queueSlackAlert(
  kind: AlertKind, eventKey: string, payload: AlertPayload, database: AlertDatabase = db,
): Promise<void> {
  if (!slackAlertsEnabled()) return;
  // Sanitize BEFORE persistence; delivery uses the same allowlisted event fields.
  const safePayload = {
    ...payload,
    title: cleanAlertText(payload.title),
    fields: Object.fromEntries(Object.entries(payload.fields).map(([key, value]) =>
      [key, value == null ? null : cleanAlertText(value)])),
  };
  try {
    await database.execute(sql`
      INSERT INTO slack_notifications (id, event_key, kind, payload)
      VALUES (${randomUUID()}, ${eventKey}, ${kind}, ${JSON.stringify(safePayload)}::jsonb)
      ON CONFLICT (event_key) DO NOTHING
    `);
  } catch {
    // Drizzle errors may include SQL parameters. Don't expose the alert payload in logs.
    throw new Error("Slack notification could not be queued");
  }
}

export class SlackDeliveryError extends Error {
  constructor(public code: string, public retryAfter = 0) { super(code); }
}

export async function postSlackMessage(kind: AlertKind, payload: AlertPayload, id?: string): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      sendSlackMessage(kind, payload, id),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new SlackDeliveryError("delivery_timeout")), 10_000);
        timer.unref();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function sendSlackMessage(kind: AlertKind, payload: AlertPayload, id?: string): Promise<string> {
  const message = buildSlackMessage(kind, payload, id);
  // Do not fall back to the recipient's personal account when bot delivery fails.
  const response = slackAlertTransport() === "bot"
    ? await postSlackBotMessage(message)
    : await connectors.proxy("slack", "/chat.postMessage", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(message),
    });
  if (!response.ok) {
    throw new SlackDeliveryError(`HTTP_${response.status}`, Number(response.headers.get("retry-after")) || 0);
  }
  const result = await response.json() as { ok?: boolean; error?: string; ts?: string };
  if (!result.ok || !result.ts) {
    // Never log Slack's raw body; it can echo customer details.
    throw new SlackDeliveryError(result.error?.replace(/[^a-z_]/g, "").slice(0, 60) || "invalid_response");
  }
  return result.ts;
}

let draining: Promise<void> | undefined;
export function drainSlackAlerts(): Promise<void> {
  if (!slackAlertsEnabled()) return Promise.resolve();
  if (draining) return draining;
  draining = drainBatch().catch(() => {
    logger.error("Slack notification queue unavailable; pending notifications will retry");
  }).finally(() => { draining = undefined; });
  return draining;
}

async function drainBatch(): Promise<void> {
  // One due row per channel per batch, shared leases across autoscale replicas.
  const { rows } = await pool.query<{
    id: string; kind: AlertKind; payload: AlertPayload; attempts: number;
  }>(`
    UPDATE slack_notifications SET lease_until = now() + interval '90 seconds', attempts = attempts + 1
    WHERE id IN (
      SELECT n.id FROM slack_notifications n
      WHERE n.id IN (
        SELECT DISTINCT ON (kind) id FROM slack_notifications
        WHERE delivered_at IS NULL AND attempts < 12 AND next_attempt_at <= now()
          AND (lease_until IS NULL OR lease_until < now())
        ORDER BY kind, created_at
      )
      ORDER BY n.created_at LIMIT 6 FOR UPDATE SKIP LOCKED
    )
    RETURNING id, kind, payload, attempts
  `);
  await Promise.all(rows.map(async (row) => {
    try {
      const ts = await postSlackMessage(row.kind, row.payload, row.id);
      await pool.query(
        "UPDATE slack_notifications SET delivered_at = now(), slack_ts = $2, payload = '{}'::jsonb, lease_until = NULL, last_error = NULL WHERE id = $1",
        [row.id, ts],
      );
    } catch (error) {
      const code = error instanceof SlackDeliveryError ? error.code : "delivery_unavailable";
      const seconds = Math.max(error instanceof SlackDeliveryError ? error.retryAfter : 0, Math.min(3600, 15 * 2 ** row.attempts));
      await pool.query(
        "UPDATE slack_notifications SET lease_until = NULL, next_attempt_at = now() + ($2 * interval '1 second'), last_error = $3 WHERE id = $1",
        [row.id, seconds, code],
      );
      logger.warn({ notificationId: row.id, attempts: row.attempts, code }, "Slack notification delivery deferred");
      if (row.attempts >= 12) logger.error({ notificationId: row.id, code }, "Slack notification exhausted retries; operator action needed");
    }
  }));
}

export function startSlackAlertWorker(): void {
  if (!slackAlertsEnabled()) return;
  productionOrigin(); // Fail clearly on misconfiguration rather than linking to a guessed domain.
  slackAdminMention();
  if (slackAlertTransport() === "bot") validateSlackBotConfiguration();
  void drainSlackAlerts();
  setInterval(() => { void drainSlackAlerts(); }, 15_000).unref();
}