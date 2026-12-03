import Stripe from "stripe";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, integrationsTable } from "@workspace/db";
import { logger } from "../lib/logger.js";

type InvoiceBalance = { status?: string | null; total?: string | null; paid_amount?: string | null; advance_from_quotation?: string | null };
export function invoiceBalance(invoice: InvoiceBalance) {
  const values = [invoice.total ?? "0", invoice.paid_amount ?? "0", invoice.advance_from_quotation ?? "0"].map(Number);
  const valid = values.every(value => Number.isFinite(value) && value >= 0);
  const cents = valid ? Math.max(0, Math.round(values[0] * 100) - Math.round(values[1] * 100) - Math.round(values[2] * 100)) : 0;
  return { cents, paid: invoice.status === "paid" || (valid && cents === 0), payable: valid && cents > 0 && !["paid", "void"].includes(invoice.status ?? "") };
}

export function workshopStripeKey(integration: { enabled: boolean; config: unknown } | undefined, production = process.env.REPLIT_DEPLOYMENT === "1"): string | null {
  if (!integration?.enabled || !integration.config || typeof integration.config !== "object") return null;
  const config = integration.config as Record<string, unknown>;
  const key = config.secret_key ?? config.api_key;
  if (typeof key !== "string" || !/^(sk|rk)_(live|test)_[A-Za-z0-9]+$/.test(key)) return null;
  if (!production && /^(sk|rk)_live_/.test(key)) return null;
  return key;
}

export async function createWorkshopInvoiceLink(opts: {
  tenantId: string; invoiceId: string; invoiceRef: string; totalCents: number; currency: string;
  receiptUrl: string; customerName?: string; customerEmail?: string; existingSessionId?: string | null;
}): Promise<{ url: string; sessionId: string } | null> {
  // Invoice collection belongs to the workshop, never the platform's subscription billing account.
  // Preview must not create external payment sessions, even when test keys exist.
  if (process.env.REPLIT_DEPLOYMENT !== "1" || !Number.isSafeInteger(opts.totalCents) || opts.totalCents <= 0) return null;
  const [integration] = await db.select().from(integrationsTable)
    .where(and(eq(integrationsTable.tenant_id, opts.tenantId), eq(integrationsTable.type, "stripe"))).limit(1);
  const key = workshopStripeKey(integration);
  if (!key) return null;
  try {
    const stripe = new Stripe(key, { apiVersion: "2025-08-27.basil" as any });
    if (opts.existingSessionId) {
      let previous: Stripe.Checkout.Session | null = null;
      try { previous = await stripe.checkout.sessions.retrieve(opts.existingSessionId); }
      catch (error) {
        // A legacy platform-owned session is not a workshop-owned payment link.
        // Network/auth errors must not create an additional session.
        if ((error as { code?: string }).code !== "resource_missing") throw error;
      }
      if (previous) {
        if (previous.metadata?.tenant_id !== opts.tenantId || previous.metadata?.invoice_id !== opts.invoiceId) return null;
        if (previous.status === "complete" || previous.payment_status !== "unpaid") return null;
        if (previous.status === "open") {
          if (previous.amount_total === opts.totalCents && previous.currency === opts.currency.toLowerCase() && previous.url) {
            return { url: previous.url, sessionId: previous.id };
          }
          // Partial/counter payments can change the balance: retire the stale amount first.
          await stripe.checkout.sessions.expire(previous.id);
        }
      }
    }
    const idempotencyKey = `workshop-invoice-${createHash("sha256").update(JSON.stringify([
      opts.tenantId, opts.invoiceId, opts.totalCents, opts.currency.toLowerCase(), opts.existingSessionId ?? null,
    ])).digest("hex")}`;
    const session = await stripe.checkout.sessions.create({
      payment_method_types: ["card"], mode: "payment",
      line_items: [{ price_data: { currency: opts.currency.toLowerCase(), unit_amount: opts.totalCents,
        product_data: { name: `Invoice ${opts.invoiceRef}`, description: opts.customerName ? `Payment for ${opts.customerName}` : undefined } }, quantity: 1 }],
      metadata: { invoice_id: opts.invoiceId, invoice_ref: opts.invoiceRef, tenant_id: opts.tenantId },
      ...(opts.customerEmail ? { customer_email: opts.customerEmail } : {}),
      success_url: opts.receiptUrl, cancel_url: opts.receiptUrl,
    }, { idempotencyKey });
    return session.url ? { url: session.url, sessionId: session.id } : null;
  } catch {
    // SDK error messages can contain credentials; never log them.
    logger.warn({ invoiceId: opts.invoiceId }, "Workshop invoice payment link unavailable");
    return null;
  }
}
