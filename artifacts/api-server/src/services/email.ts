import { Resend } from "resend";
import { outboundMessagingEnabled } from "./outboundMessagingPolicy.js";
import { escapeReportHtml } from "./completionReportEmail.js";
import { db, tenantSettingsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import crypto from "crypto";
import { logger } from "../lib/logger.js";

// Fail closed: quote action links are a public, state-changing surface —
// never sign them with an operational secret (like RESEND_API_KEY) as fallback.
const TOKEN_SECRET = process.env.SESSION_SECRET;
if (!TOKEN_SECRET) {
  throw new Error("SESSION_SECRET must be set to sign quote action tokens");
}

const QUOTE_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/**
 * Converts a stored root-relative asset path (e.g. /api/storage/objects/<id>)
 * into an absolute URL usable from email clients and external viewers.
 */
export function absoluteAssetUrl(path: string | null | undefined): string | undefined {
  if (!path) return undefined;
  if (/^https?:\/\//i.test(path)) return path;
  const base = process.env.APP_URL
    ?? (process.env.REPLIT_DEV_DOMAIN ? `https://${process.env.REPLIT_DEV_DOMAIN}` : "https://www.ceeda.me");
  return `${base}${path.startsWith("/") ? "" : "/"}${path}`;
}

export function generateQuoteActionToken(quotationId: string, action: "approve" | "reject", version?: string): string {
  const exp = Date.now() + QUOTE_TOKEN_TTL_MS;
  const payload = `${quotationId}:${action}:${exp}${version ? `:${version}` : ""}`;
  const hmac = crypto.createHmac("sha256", TOKEN_SECRET!).update(payload).digest("hex");
  return Buffer.from(`${payload}:${hmac}`).toString("base64url");
}

export function verifyQuoteActionToken(token: string): { quotationId: string; action: "approve" | "reject"; version?: string } | null {
  try {
    const decoded = Buffer.from(token, "base64url").toString("utf-8");
    const parts = decoded.split(":");
    if (parts.length !== 4 && parts.length !== 5) return null;
    const [quotationId, action, expStr] = parts;
    const version = parts.length === 5 ? parts[3] : undefined;
    const hmac = parts[parts.length - 1];
    if (action !== "approve" && action !== "reject") return null;
    const exp = parseInt(expStr, 10);
    if (!Number.isFinite(exp) || Date.now() > exp) return null;
    const expected = crypto.createHmac("sha256", TOKEN_SECRET!).update(parts.slice(0, -1).join(":")).digest("hex");
    if (hmac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(hmac), Buffer.from(expected))) return null;
    return { quotationId, action, ...(version ? { version } : {}) };
  } catch {
    return null;
  }
}

export function quoteActionResultHtml(shopName: string, action: "approve" | "reject", quoteRef: string, success: boolean, message?: string): string {
  const icon = success
    ? (action === "approve" ? "&#10004;" : "&#10006;")
    : "&#9888;";
  const iconColor = success
    ? (action === "approve" ? "#16a34a" : "#dc2626")
    : "#f59e0b";
  const title = success
    ? (action === "approve" ? "Quotation Approved" : "Quotation Rejected")
    : "Action Failed";
  const body = message
    ? message
    : success
      ? (action === "approve"
          ? `You have approved quotation <strong>${quoteRef}</strong>. The workshop will proceed with the work.`
          : `You have rejected quotation <strong>${quoteRef}</strong>. The workshop has been notified.`)
      : "Something went wrong. Please contact the workshop.";

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${title}</title></head>
<body style="margin:0;padding:0;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;display:flex;justify-content:center;align-items:center;min-height:100vh;">
<div style="background:#fff;border-radius:16px;padding:48px;max-width:440px;text-align:center;box-shadow:0 4px 24px rgba(0,0,0,0.08);">
  <div style="font-size:56px;color:${iconColor};margin-bottom:16px;">${icon}</div>
  <h1 style="margin:0 0 8px;font-size:22px;color:#0a0a0a;">${title}</h1>
  <p style="margin:0 0 24px;font-size:15px;color:#71717a;line-height:1.6;">${body}</p>
  <p style="margin:0;font-size:13px;color:#a1a1aa;">${shopName} via ceeda</p>
</div>
</body></html>`;
}

let _resend: Resend | null = null;
function getResend(): Resend | null {
  if (!process.env.RESEND_API_KEY) return null;
  if (!_resend) _resend = new Resend(process.env.RESEND_API_KEY);
  return _resend;
}

export interface TenantEmailConfig {
  fromName?: string;
  replyTo?: string;
}

export async function getTenantEmailConfig(tenantId: string, connection: Pick<typeof db, "select"> = db): Promise<TenantEmailConfig> {
  const [settings] = await connection
    .select({
      email_from_name: tenantSettingsTable.email_from_name,
      email_reply_to: tenantSettingsTable.email_reply_to,
    })
    .from(tenantSettingsTable)
    .where(eq(tenantSettingsTable.tenant_id, tenantId))
    .limit(1);

  return {
    fromName: settings?.email_from_name ?? undefined,
    replyTo: settings?.email_reply_to ?? undefined,
  };
}

const VERIFIED_DOMAIN = process.env.EMAIL_FROM_DOMAIN;
const DEFAULT_FROM_EMAIL = VERIFIED_DOMAIN
  ? `info@${VERIFIED_DOMAIN}`
  : "onboarding@resend.dev";

function buildFrom(shopName: string, config: TenantEmailConfig): string {
  const name = config.fromName || shopName || "ceeda";
  return `${name} <${DEFAULT_FROM_EMAIL}>`;
}

interface SendEmailParams {
  attachments?: { filename: string; content: Buffer; contentId?: string }[];
  to: string;
  subject: string;
  html: string;
  tenantId: string;
  shopName: string;
  idempotencyKey?: string;
  /** Account-token emails must not log provider messages, addresses or links. */
  sensitive?: boolean;
  deliveryTimeoutMs?: number;
  /** Supply a config read on the caller's transaction to avoid nested pool use. */
  tenantEmailConfig?: TenantEmailConfig;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function sendEmail({ to, subject, html, tenantId, shopName, idempotencyKey, attachments, sensitive, deliveryTimeoutMs, tenantEmailConfig }: SendEmailParams) {
  if (!outboundMessagingEnabled()) {
    return { success: false, reason: "outgoing_email_disabled_in_testing" };
  }
  const resend = getResend();
  if (!resend) {
    console.warn("[email] RESEND_API_KEY not set — skipping email send");
    return { success: false, reason: "no_api_key" };
  }

  // getTenantEmailConfig requires a valid UUID — guard against platform-user nulls
  let config: TenantEmailConfig = tenantEmailConfig ?? {};
  if (!tenantEmailConfig && UUID_RE.test(tenantId)) {
    try {
      config = await getTenantEmailConfig(tenantId);
    } catch (e: any) {
      if (sensitive) logger.warn("Account email configuration lookup failed; using defaults");
      else console.warn("[email] getTenantEmailConfig failed, using defaults:", e.message);
    }
  }
  const from = buildFrom(shopName, config);

  try {
    // The SDK forwards request options to fetch. Abort the HTTP call rather
    // than racing a still-running send against a timeout and releasing locks.
    const requestOptions = idempotencyKey || deliveryTimeoutMs ? {
      idempotencyKey,
      ...(deliveryTimeoutMs ? { signal: AbortSignal.timeout(deliveryTimeoutMs) } : {}),
    } : undefined;
    const result = await resend.emails.send({
      from,
      to,
      subject,
      html,
      replyTo: config.replyTo || undefined,
      attachments,
    }, requestOptions);

    if (result.error) {
      if (sensitive) logger.warn("Account email was not accepted by the provider");
      else console.error("[email] Resend error:", result.error);
      return { success: false, reason: result.error.message };
    }

    if (sensitive) logger.info("Account email accepted by provider");
    else console.log(`[email] Sent to ${to}: "${subject}"`);
    return { success: true, id: result.data?.id };
  } catch (err: any) {
    if (sensitive) logger.warn("Account email delivery failed");
    else console.error("[email] Send failed:", err.message);
    return { success: false, reason: err.message };
  }
}

export async function sendPlatformEmail({ to, subject, html, replyTo }: { to: string; subject: string; html: string; replyTo?: string }) {
  if (!outboundMessagingEnabled()) {
    return { success: false, reason: "outgoing_email_disabled_in_testing" };
  }
  const resend = getResend();
  if (!resend) {
    console.warn("[email] RESEND_API_KEY not set — skipping email send");
    return { success: false, reason: "no_api_key" };
  }

  const from = `ceeda Platform <${DEFAULT_FROM_EMAIL}>`;

  try {
    const result = await resend.emails.send({ from, to, subject, html, ...(replyTo ? { replyTo } : {}) });

    if (result.error) {
      console.error("[email] Resend error:", result.error);
      return { success: false, reason: result.error.message };
    }

    console.log(`[email] Platform email sent to ${to}: "${subject}"`);
    return { success: true, id: result.data?.id };
  } catch (err: any) {
    console.error("[email] Send failed:", err.message);
    return { success: false, reason: err.message };
  }
}

export function passwordResetEmailHtml(opts: {
  shopName: string;
  userName: string;
  resetUrl: string;
}): string {
  const content = `
    <h2 style="margin:0 0 8px;font-size:20px;color:#0a0a0a;">Reset your password</h2>
    <p style="margin:0 0 20px;font-size:15px;color:#71717a;line-height:1.6;">Hi ${opts.userName},</p>
    <p style="margin:0 0 24px;font-size:15px;color:#3f3f46;line-height:1.6;">
      We received a request to reset the password for your account. Click the button below to set a new password.
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 32px;">
      <tr><td style="background:#0a0a0a;border-radius:8px;">
        <a href="${opts.resetUrl}" style="display:inline-block;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;padding:14px 36px;">
          Reset password &rarr;
        </a>
      </td></tr>
    </table>
    <p style="margin:0 0 8px;font-size:13px;color:#71717a;line-height:1.6;">
      This link expires in <strong>30 minutes</strong>. If you did not request a password reset, you can safely ignore this email.
    </p>
    <p style="margin:0;font-size:13px;color:#a1a1aa;line-height:1.6;">
      If the button doesn't work, copy and paste this link into your browser:<br>
      <a href="${opts.resetUrl}" style="color:#71717a;word-break:break-all;">${opts.resetUrl}</a>
    </p>`;
  return baseTemplate(opts.shopName, content);
}

export function emailVerificationEmailHtml(opts: {
  shopName: string;
  userName: string;
  verifyUrl: string;
}): string {
  const content = `
    <h2 style="margin:0 0 8px;font-size:20px;color:#0a0a0a;">Verify your email</h2>
    <p style="margin:0 0 20px;font-size:15px;color:#71717a;line-height:1.6;">Hi ${opts.userName},</p>
    <p style="margin:0 0 24px;font-size:15px;color:#3f3f46;line-height:1.6;">
      Please confirm your email address for your workshop account.
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 32px;">
      <tr><td style="background:#0a0a0a;border-radius:8px;">
        <a href="${opts.verifyUrl}" style="display:inline-block;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;padding:14px 36px;">
          Verify email &rarr;
        </a>
      </td></tr>
    </table>
    <p style="margin:0 0 8px;font-size:13px;color:#71717a;line-height:1.6;">
      This link expires in <strong>24 hours</strong>. If you didn't create an account, you can ignore this email.
    </p>
    <p style="margin:0;font-size:13px;color:#a1a1aa;line-height:1.6;">
      If the button doesn't work, copy and paste this link into your browser:<br>
      <a href="${opts.verifyUrl}" style="color:#71717a;word-break:break-all;">${opts.verifyUrl}</a>
    </p>`;
  return baseTemplate(opts.shopName, content);
}

export function adminInviteEmailHtml(opts: {
  userName: string;
  role: string;
  loginUrl: string;
}): string {
  const roleLabels: Record<string, string> = {
    platform_admin: "Admin",
    platform_support: "Support",
    platform_finance: "Finance",
    platform_readonly: "Read-only",
  };
  const roleLabel = roleLabels[opts.role] ?? opts.role;

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:32px 16px;">
<tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.08);">
<tr><td style="background:#0a0a0a;padding:20px 32px;">
  <span style="color:#ffffff;font-size:22px;font-weight:700;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">ceeda»</span>
  <span style="color:#a1a1aa;font-size:13px;margin-left:8px;">Platform Admin</span>
</td></tr>
<tr><td style="padding:40px 32px;">
  <h2 style="margin:0 0 8px;font-size:22px;color:#0a0a0a;">You've been invited</h2>
  <p style="margin:0 0 24px;font-size:15px;color:#71717a;line-height:1.6;">
    Hi ${opts.userName},
  </p>
  <p style="margin:0 0 16px;font-size:15px;color:#3f3f46;line-height:1.6;">
    You've been added to the <strong>ceeda</strong> platform admin console with the role of <strong>${roleLabel}</strong>.
  </p>
  <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
    <tr><td style="padding:16px;background:#f4f4f5;border-radius:8px;">
      <table width="100%" cellpadding="0" cellspacing="0">
        <tr>
          <td style="font-size:13px;color:#71717a;padding:4px 0;">Role</td>
          <td align="right" style="font-size:13px;font-weight:600;color:#0a0a0a;padding:4px 0;">${roleLabel}</td>
        </tr>
      </table>
    </td></tr>
  </table>
  <p style="margin:0 0 24px;font-size:15px;color:#3f3f46;line-height:1.6;">
    Click the button below to access the admin console and set your password:
  </p>
  <table cellpadding="0" cellspacing="0" style="margin:0 0 32px;">
    <tr><td style="background:#0a0a0a;border-radius:8px;">
      <a href="${opts.loginUrl}" style="display:inline-block;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;padding:14px 36px;">
        Access Admin Console &rarr;
      </a>
    </td></tr>
  </table>
  <p style="margin:0;font-size:13px;color:#a1a1aa;line-height:1.6;">
    If the button doesn't work, copy and paste this link into your browser:<br>
    <a href="${opts.loginUrl}" style="color:#71717a;word-break:break-all;">${opts.loginUrl}</a>
  </p>
</td></tr>
<tr><td style="padding:20px 32px;background:#fafafa;border-top:1px solid #e4e4e7;">
  <p style="margin:0;font-size:12px;color:#a1a1aa;text-align:center;">
    ceeda Platform Admin
  </p>
</td></tr>
</table>
</td></tr>
</table>
</body></html>`;
}

export function teamInviteEmailHtml(opts: {
  shopName: string;
  userName: string;
  role: string;
  inviteUrl: string;
  email: string;
}): string {
  opts = Object.fromEntries(Object.entries(opts).map(([key, value]) => [key, escapeReportHtml(value)])) as typeof opts;
  const roleLabels: Record<string, string> = {
    owner: "Owner",
    admin: "Admin",
    service_advisor: "Service Advisor",
    technician: "Technician",
    cashier: "Finance",
    parts_manager: "Parts Manager",
    receptionist: "Receptionist",
  };
  const roleLabel = roleLabels[opts.role] ?? opts.role;

  const credentialsBlock = `
      <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
        <tr><td style="padding:16px;background:#f4f4f5;border-radius:8px;">
          <table width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="font-size:13px;color:#71717a;padding:4px 0;">Email</td>
              <td align="right" style="font-size:13px;font-weight:600;color:#0a0a0a;padding:4px 0;">${opts.email}</td>
            </tr>
            <tr>
              <td style="font-size:13px;color:#71717a;padding:4px 0;">Role</td>
              <td align="right" style="font-size:13px;font-weight:600;color:#0a0a0a;padding:4px 0;">${roleLabel}</td>
            </tr>
          </table>
        </td></tr>
      </table><p style="font-size:14px;color:#71717a;">Set your own password using this one-time link. It expires in 7 days. No password is included in this email.</p>`;

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:32px 16px;">
<tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.08);">
<tr><td style="background:#161aff;padding:20px 32px;">
  <span style="color:#ffffff;font-size:22px;font-weight:700;">${opts.shopName}</span>
  <span style="color:#c5c6ff;font-size:13px;margin-left:8px;">via ceeda</span>
</td></tr>
<tr><td style="padding:40px 32px;">
  <h2 style="margin:0 0 8px;font-size:22px;color:#0a0a0a;">You've been invited to join ${opts.shopName}</h2>
  <p style="margin:0 0 24px;font-size:15px;color:#71717a;line-height:1.6;">
    Hi ${opts.userName},
  </p>
  <p style="margin:0 0 16px;font-size:15px;color:#3f3f46;line-height:1.6;">
    You've been added to <strong>${opts.shopName}</strong> on ceeda as a <strong>${roleLabel}</strong>.
  </p>
  ${credentialsBlock}
  <table cellpadding="0" cellspacing="0" style="margin:0 0 32px;">
    <tr><td style="background:#161aff;border-radius:8px;">
      <a href="${opts.inviteUrl}" style="display:inline-block;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;padding:14px 36px;">
        Accept invitation &amp; set password &rarr;
      </a>
    </td></tr>
  </table>
  <p style="margin:0;font-size:13px;color:#a1a1aa;line-height:1.6;">
    If the button doesn't work, copy and paste this link into your browser:<br>
    <a href="${opts.inviteUrl}" style="color:#71717a;word-break:break-all;">${opts.inviteUrl}</a>
  </p>
</td></tr>
<tr><td style="padding:20px 32px;background:#fafafa;border-top:1px solid #e4e4e7;">
  <p style="margin:0;font-size:12px;color:#a1a1aa;text-align:center;">
    ${opts.shopName} &middot; Powered by ceeda
  </p>
</td></tr>
</table>
</td></tr>
</table>
</body></html>`;
}

function formatCurrency(amount: string | number, currency: string = "AED"): string {
  const num = typeof amount === "string" ? parseFloat(amount) : amount;
  return `${num.toFixed(2)} ${currency}`;
}

function formatDate(date: string | Date): string {
  return new Date(date).toLocaleDateString("en-AE", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export function baseTemplate(shopName: string, content: string, logoUrl?: string | null): string {
  const headerBrand = logoUrl
    ? `<table cellpadding="0" cellspacing="0"><tr>
        <td style="padding-right:12px;"><img src="${logoUrl}" alt="${shopName}" height="36" style="display:block;max-height:36px;border-radius:6px;background:#ffffff;padding:2px;" /></td>
        <td><span style="color:#ffffff;font-size:18px;font-weight:700;">${shopName}</span></td>
      </tr></table>`
    : `<span style="color:#ffffff;font-size:18px;font-weight:700;">${shopName}</span>`;
  return baseTemplateInner(headerBrand, shopName, content);
}

function baseTemplateInner(headerBrand: string, shopName: string, content: string): string {
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:32px 16px;">
<tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.1);">
<tr><td style="background:#0a0a0a;padding:20px 32px;">
  ${headerBrand}
</td></tr>
<tr><td style="padding:32px;">
  ${content}
</td></tr>
<tr><td style="padding:20px 32px;background:#fafafa;border-top:1px solid #e4e4e7;">
  <p style="margin:0;font-size:12px;color:#a1a1aa;text-align:center;">
    Sent by ${shopName} via ceeda
  </p>
</td></tr>
</table>
</td></tr>
</table>
</body></html>`;
}

interface LineItem {
  description: string;
  type: string;
  qty: string;
  unit_price: string;
  discount: string;
  line_total: string;
}

function renderLineItemsTable(lines: LineItem[], currency: string): string {
  if (!lines.length) return "";
  const rows = lines.map(l => {
    const isDiscount = l.type === "discount" || parseFloat(l.line_total ?? "0") < 0;
    const textColor = isDiscount ? "#ea580c" : "#3f3f46";
    const totalColor = isDiscount ? "#ea580c" : "#0a0a0a";
    return `
    <tr>
      <td style="padding:8px 12px;border-bottom:1px solid #e4e4e7;font-size:13px;color:${textColor};">${l.description}${isDiscount ? ` <span style="color:#ea580c;font-size:11px;">(discount)</span>` : l.type !== "labour" ? ` <span style="color:#a1a1aa;font-size:11px;">(${l.type})</span>` : ""}</td>
      <td align="center" style="padding:8px 12px;border-bottom:1px solid #e4e4e7;font-size:13px;color:${textColor};">${parseFloat(l.qty)}</td>
      <td align="right" style="padding:8px 12px;border-bottom:1px solid #e4e4e7;font-size:13px;color:${textColor};">${formatCurrency(l.unit_price, currency)}</td>
      <td align="right" style="padding:8px 12px;border-bottom:1px solid #e4e4e7;font-size:13px;font-weight:600;color:${totalColor};">${formatCurrency(l.line_total, currency)}</td>
    </tr>`;
  }).join("");

  return `
    <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;border:1px solid #e4e4e7;border-radius:8px;overflow:hidden;">
      <tr style="background:#f4f4f5;">
        <th align="left" style="padding:10px 12px;font-size:12px;font-weight:600;color:#71717a;text-transform:uppercase;letter-spacing:0.5px;">Description</th>
        <th align="center" style="padding:10px 12px;font-size:12px;font-weight:600;color:#71717a;text-transform:uppercase;letter-spacing:0.5px;">Qty</th>
        <th align="right" style="padding:10px 12px;font-size:12px;font-weight:600;color:#71717a;text-transform:uppercase;letter-spacing:0.5px;">Price</th>
        <th align="right" style="padding:10px 12px;font-size:12px;font-weight:600;color:#71717a;text-transform:uppercase;letter-spacing:0.5px;">Total</th>
      </tr>
      ${rows}
    </table>`;
}

function renderSummaryRows(opts: { subtotal?: string; discount?: string; taxRate?: string; taxAmount?: string; total: string; currency: string }): string {
  const rows: string[] = [];
  if (opts.subtotal && parseFloat(opts.subtotal) > 0) {
    rows.push(`<tr><td style="font-size:13px;color:#71717a;padding:4px 0;">Subtotal</td><td align="right" style="font-size:13px;color:#3f3f46;padding:4px 0;">${formatCurrency(opts.subtotal, opts.currency)}</td></tr>`);
  }
  if (opts.discount && parseFloat(opts.discount) > 0) {
    rows.push(`<tr><td style="font-size:13px;color:#71717a;padding:4px 0;">Discount</td><td align="right" style="font-size:13px;color:#ea580c;padding:4px 0;">-${formatCurrency(opts.discount, opts.currency)}</td></tr>`);
  }
  if (opts.taxAmount && parseFloat(opts.taxAmount) > 0) {
    rows.push(`<tr><td style="font-size:13px;color:#71717a;padding:4px 0;">VAT (${opts.taxRate ?? "5"}%)</td><td align="right" style="font-size:13px;color:#3f3f46;padding:4px 0;">${formatCurrency(opts.taxAmount, opts.currency)}</td></tr>`);
  }
  rows.push(`<tr><td style="font-size:14px;font-weight:700;color:#0a0a0a;padding:8px 0 4px;border-top:2px solid #e4e4e7;">Total</td><td align="right" style="font-size:14px;font-weight:700;color:#0a0a0a;padding:8px 0 4px;border-top:2px solid #e4e4e7;">${formatCurrency(opts.total, opts.currency)}</td></tr>`);
  return rows.join("");
}

export function invoiceEmailHtml(opts: {
  preparedByName?: string | null;
  shopName: string;
  logoUrl?: string | null;
  invoiceRef: string;
  clientName: string;
  total: string;
  currency: string;
  dueDate?: string | null;
  subtotal?: string;
  discount?: string;
  taxRate?: string;
  taxAmount?: string;
  lineItems?: LineItem[];
  vehicleInfo?: string;
  notes?: string | null;
  paymentUrl?: string | null;
  paymentStatus?: "paid" | "unpaid";
  paidAmount?: string;
  jobReport?: string[];
  completionReportHtml?: string;
  advanceFromQuotation?: string;
}): string {
  const total = Number(opts.total), paid = Number(opts.paidAmount ?? "0"), advance = Number(opts.advanceFromQuotation ?? "0");
  const validBalance = [total, paid, advance].every(value => Number.isFinite(value) && value >= 0);
  const balanceDue = validBalance ? Math.max(0, Math.round(total * 100) - Math.round(paid * 100) - Math.round(advance * 100)) / 100 : 0;
  const isPaid = opts.paymentStatus === "paid" || (validBalance && balanceDue === 0);
  const payNowButton = isPaid ? `<p style="margin:0 0 24px;text-align:center;color:#15803d;font-size:16px;font-weight:600;">Paid</p>` : opts.paymentUrl && validBalance ? `
    <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
      <tr>
        <td align="center">
          <a href="${opts.paymentUrl}" style="display:inline-block;background:#0a0a0a;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;padding:14px 48px;border-radius:8px;">Pay Now</a>
        </td>
      </tr>
    </table>` : "";

  const content = `
    <h2 style="margin:0 0 8px;font-size:20px;color:#0a0a0a;">Invoice ${opts.invoiceRef}</h2>
    ${opts.preparedByName ? `<p style="font-size:13px;color:#71717a;">Prepared by: ${escapeReportHtml(opts.preparedByName)}</p>` : ""}
    <p style="margin:0 0 24px;color:#71717a;font-size:14px;">Hi ${opts.clientName},</p>
    <p style="margin:0 0 16px;font-size:14px;color:#3f3f46;">
      Please find your invoice details below:
    </p>
    <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;">
      <tr>
        <td style="padding:12px 16px;background:#f4f4f5;border-radius:8px;">
          <table width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="font-size:13px;color:#71717a;padding:4px 0;">Invoice No.</td>
              <td align="right" style="font-size:13px;font-weight:600;color:#0a0a0a;padding:4px 0;">${opts.invoiceRef}</td>
            </tr>
            ${opts.dueDate ? `<tr>
              <td style="font-size:13px;color:#71717a;padding:4px 0;">Due Date</td>
              <td align="right" style="font-size:13px;font-weight:600;color:#0a0a0a;padding:4px 0;">${formatDate(opts.dueDate)}</td>
            </tr>` : ""}
            ${opts.vehicleInfo ? `<tr>
              <td style="font-size:13px;color:#71717a;padding:4px 0;">Vehicle</td>
              <td align="right" style="font-size:13px;font-weight:600;color:#0a0a0a;padding:4px 0;">${opts.vehicleInfo}</td>
            </tr>` : ""}
          </table>
        </td>
      </tr>
    </table>
    ${opts.lineItems?.length ? `<h3 style="margin:0 0 12px;font-size:15px;color:#0a0a0a;">Items</h3>` : ""}
    ${renderLineItemsTable(opts.lineItems ?? [], opts.currency)}
    <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
      <tr><td style="padding:12px 16px;background:#f4f4f5;border-radius:8px;">
        <table width="100%" cellpadding="0" cellspacing="0">
          ${renderSummaryRows({ subtotal: opts.subtotal, discount: opts.discount, taxRate: opts.taxRate, taxAmount: opts.taxAmount, total: opts.total, currency: opts.currency })}
          ${paid > 0 ? `<tr>
            <td style="font-size:13px;color:#16a34a;padding:4px 0;">Payments Received</td>
            <td align="right" style="font-size:13px;font-weight:600;color:#16a34a;padding:4px 0;">−${formatCurrency(String(paid), opts.currency)}</td>
          </tr>` : ""}
          ${advance > 0 ? `
          <tr>
            <td style="font-size:13px;color:#16a34a;padding:4px 0;">Advance Paid</td>
            <td align="right" style="font-size:13px;font-weight:600;color:#16a34a;padding:4px 0;">−${formatCurrency(String(advance), opts.currency)}</td>
          </tr>` : ""}
          ${advance > 0 || paid > 0 || isPaid ? `<tr>
            <td style="font-size:14px;font-weight:700;color:#0a0a0a;padding:8px 0 4px;border-top:1px solid #e4e4e7;">Balance Due</td>
            <td align="right" style="font-size:14px;font-weight:700;color:#0a0a0a;padding:8px 0 4px;border-top:1px solid #e4e4e7;">${formatCurrency(String(isPaid ? 0 : balanceDue), opts.currency)}</td>
          </tr>` : ""}
        </table>
      </td></tr>
    </table>
    ${payNowButton}
    ${opts.completionReportHtml || (opts.jobReport?.length ? `
    <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;">
      <tr>
        <td style="padding:12px 16px;background:#f0f9ff;border-radius:8px;border-left:4px solid #3b82f6;">
          <p style="margin:0 0 8px;font-size:14px;font-weight:600;color:#1e40af;">Job Report</p>
          ${opts.jobReport.map(n => `<p style="margin:0 0 6px;font-size:13px;color:#3f3f46;white-space:pre-line;">${escapeReportHtml(n)}</p>`).join("")}
        </td>
      </tr>
    </table>` : "")}
    ${opts.notes ? `<p style="margin:0 0 16px;font-size:13px;color:#71717a;font-style:italic;">Note: ${opts.notes}</p>` : ""}
    <p style="margin:0;font-size:14px;color:#3f3f46;">
      If you have any questions, please don't hesitate to reach out.
    </p>`;
  return baseTemplate(opts.shopName, content, opts.logoUrl);
}

export function quotationEmailHtml(opts: {
  preparedByName?: string | null;
  shopName: string;
  logoUrl?: string | null;
  quoteRef: string;
  clientName: string;
  total: string;
  currency: string;
  expiresAt?: string | null;
  subtotal?: string;
  discount?: string;
  taxRate?: string;
  taxAmount?: string;
  lineItems?: LineItem[];
  vehicleInfo?: string;
  notes?: string | null;
  approveUrl?: string;
  rejectUrl?: string;
  advanceType?: string;
  advanceAmount?: string;
}): string {
  // Inspection summaries are stored after this heading in quotation notes.
  const notes = opts.notes?.replace(/\r\n?/g, "\n").trim() ?? "";
  const inspectionHeading = /^Inspection summary:[ \t]*\n/im.exec(notes);
  const inspectionSummary = inspectionHeading
    ? notes.slice(inspectionHeading.index + inspectionHeading[0].length).trim()
    : "";
  const otherNotes = inspectionSummary && inspectionHeading
    ? notes.slice(0, inspectionHeading.index).trim()
    : notes;
  const inspectionBox = inspectionSummary ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
      <tr><td style="padding:20px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;">
        <h3 style="margin:0 0 10px;font-size:18px;font-weight:700;font-style:normal;color:#1e3a8a;">Inspection Summary</h3>
        <p style="margin:0;font-size:16px;line-height:1.6;font-weight:400;font-style:normal;color:#27272a;overflow-wrap:anywhere;">${escapeReportHtml(inspectionSummary).replace(/\n/g, "<br />")}</p>
      </td></tr>
    </table>` : "";
  const actionButtons = (opts.approveUrl && opts.rejectUrl) ? `
    <table width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0 8px;">
      <tr>
        <td align="center">
          <p style="margin:0 0 16px;font-size:14px;color:#3f3f46;">Would you like to proceed with this quotation?</p>
          <table cellpadding="0" cellspacing="0" style="margin:0 auto;">
            <tr>
              <td style="padding-right:12px;">
                <a href="${opts.approveUrl}" style="display:inline-block;background:#16a34a;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;padding:12px 32px;border-radius:8px;">Approve</a>
              </td>
              <td>
                <a href="${opts.rejectUrl}" style="display:inline-block;background:#ffffff;color:#dc2626;font-size:14px;font-weight:600;text-decoration:none;padding:12px 32px;border-radius:8px;border:1.5px solid #dc2626;">Reject</a>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>` : "";

  const content = `
    <h2 style="margin:0 0 8px;font-size:20px;color:#0a0a0a;">Quotation ${opts.quoteRef}</h2>
    ${opts.preparedByName ? `<p style="font-size:13px;color:#71717a;">Prepared by: ${escapeReportHtml(opts.preparedByName)}</p>` : ""}
    <p style="margin:0 0 24px;color:#71717a;font-size:14px;">Hi ${opts.clientName},</p>
    <p style="margin:0 0 16px;font-size:14px;color:#3f3f46;">
      We've prepared a quotation for you. Here are the details:
    </p>
    <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;">
      <tr>
        <td style="padding:12px 16px;background:#f4f4f5;border-radius:8px;">
          <table width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="font-size:13px;color:#71717a;padding:4px 0;">Quote No.</td>
              <td align="right" style="font-size:13px;font-weight:600;color:#0a0a0a;padding:4px 0;">${opts.quoteRef}</td>
            </tr>
            ${opts.expiresAt ? `<tr>
              <td style="font-size:13px;color:#71717a;padding:4px 0;">Valid Until</td>
              <td align="right" style="font-size:13px;font-weight:600;color:#0a0a0a;padding:4px 0;">${formatDate(opts.expiresAt)}</td>
            </tr>` : ""}
            ${opts.vehicleInfo ? `<tr>
              <td style="font-size:13px;color:#71717a;padding:4px 0;">Vehicle</td>
              <td align="right" style="font-size:13px;font-weight:600;color:#0a0a0a;padding:4px 0;">${opts.vehicleInfo}</td>
            </tr>` : ""}
          </table>
        </td>
      </tr>
    </table>
    ${inspectionBox}
    ${opts.lineItems?.length ? `<h3 style="margin:0 0 12px;font-size:15px;color:#0a0a0a;">Items</h3>` : ""}
    ${renderLineItemsTable(opts.lineItems ?? [], opts.currency)}
    <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
      <tr><td style="padding:12px 16px;background:#f4f4f5;border-radius:8px;">
        <table width="100%" cellpadding="0" cellspacing="0">
          ${renderSummaryRows({ subtotal: opts.subtotal, discount: opts.discount, taxRate: opts.taxRate, taxAmount: opts.taxAmount, total: opts.total, currency: opts.currency })}
        </table>
      </td></tr>
    </table>
    ${otherNotes ? `<p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#3f3f46;font-style:normal;">Note: ${escapeReportHtml(otherNotes).replace(/\n/g, "<br />")}</p>` : ""}
    ${opts.advanceType && opts.advanceType !== "none" && opts.advanceAmount ? `
    <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;">
      <tr>
        <td style="padding:14px 16px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;">
          <p style="margin:0 0 4px;font-size:12px;font-weight:700;color:#1e40af;text-transform:uppercase;letter-spacing:0.5px;">Advance Payment Required</p>
          <p style="margin:0;font-size:15px;font-weight:700;color:#1e3a8a;">${opts.currency} ${parseFloat(opts.advanceAmount).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
          <p style="margin:4px 0 0;font-size:12px;color:#3b82f6;">An advance payment is required upon approval. You will be redirected to the payment page after approving.</p>
        </td>
      </tr>
    </table>` : ""}
    ${actionButtons}
    <p style="margin:${actionButtons ? "16px" : "0"} 0 0;font-size:13px;color:#a1a1aa;text-align:center;">
      If you have any questions, please don't hesitate to reach out.
    </p>`;
  return baseTemplate(opts.shopName, content, opts.logoUrl);
}

export function bookingConfirmationEmailHtml(opts: {
  shopName: string;
  bookingRef: string;
  clientName: string;
  scheduledAt: string;
  vehicleInfo?: string;
}): string {
  const content = `
    <h2 style="margin:0 0 8px;font-size:20px;color:#0a0a0a;">Booking Confirmed</h2>
    <p style="margin:0 0 24px;color:#71717a;font-size:14px;">Hi ${opts.clientName},</p>
    <p style="margin:0 0 16px;font-size:14px;color:#3f3f46;">
      Your booking has been confirmed. Here are the details:
    </p>
    <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
      <tr>
        <td style="padding:12px 16px;background:#f4f4f5;border-radius:8px;">
          <table width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="font-size:13px;color:#71717a;padding:4px 0;">Booking Ref</td>
              <td align="right" style="font-size:13px;font-weight:600;color:#0a0a0a;padding:4px 0;">${opts.bookingRef}</td>
            </tr>
            <tr>
              <td style="font-size:13px;color:#71717a;padding:4px 0;">Date & Time</td>
              <td align="right" style="font-size:13px;font-weight:600;color:#0a0a0a;padding:4px 0;">${formatDate(opts.scheduledAt)}</td>
            </tr>
            ${opts.vehicleInfo ? `<tr>
              <td style="font-size:13px;color:#71717a;padding:4px 0;">Vehicle</td>
              <td align="right" style="font-size:13px;font-weight:600;color:#0a0a0a;padding:4px 0;">${opts.vehicleInfo}</td>
            </tr>` : ""}
          </table>
        </td>
      </tr>
    </table>
    <p style="margin:0;font-size:14px;color:#3f3f46;">
      We look forward to seeing you. If you need to reschedule, please contact us.
    </p>`;
  return baseTemplate(opts.shopName, content);
}
