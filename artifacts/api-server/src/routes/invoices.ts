import { Router } from "express";
import { selectedChannels, sendDocumentChannel, documentHistory } from "../lib/documentMessages";
import { sql, eq, and, desc, asc, ilike, or, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  db, tenantsTable, clientsTable, vehiclesTable, usersTable,
  jobsTable, jobPartsTable, jobNotesTable, jobStatusHistoryTable,
  invoicesTable, invoiceLineItemsTable, paymentsTable,
  quotationsTable, quoteLineItemsTable,
  tenantSettingsTable, catalogItemsTable,
} from "@workspace/db";
import { getCachedTenantBySlug } from "../lib/authCache.js";
import { retryOnSeqConflict, withTenantSeqLock, type SeqTx } from "../lib/seqInsert.js";
import { sendEmail, invoiceEmailHtml, absoluteAssetUrl } from "../services/email.js";
import { approvedInvoiceReport, shortReportSummary } from "../services/completionReportEmail.js";
import { invoiceAttachment, InvoiceAttachmentError } from "../services/invoiceAttachment.js";
import { getDocumentIdentity } from "../lib/documentIdentity.js";
import { sendWhatsApp, invoiceSmsBody } from "../services/sms.js";
import { buildCustomerWhatsApp } from "../services/customerWhatsAppTemplates.js";
import { queueSlackAlert, drainSlackAlerts } from "../services/slackAlerts.js";
import { createDocToken, verifyDocToken, createPaymentReceiptToken } from "../lib/docToken.js";
import type { AuthRequest } from "../middleware/requireTenant.js";
import { advanceJobAfterInvoicePaid } from "../services/jobPaymentAdvance.js";
import { checkInvoiceNeedsSync } from "../services/invoiceSync.js";
import { INVOICE_SYNC_REQUIRED } from "../services/invoiceSyncComparison.js";
import { invalidTenantReference } from "../lib/tenantReferences.js";
import { createWorkshopInvoiceLink, invoiceBalance } from "../services/invoicePayments.js";

const router = Router();

// Match the invoice module's existing role policy on every endpoint, including
// direct API calls. Anonymous PDF requests still require their signed document token.
router.use((req: AuthRequest, res, next) => {
  if (!req.user && req.method === "GET" && /^\/[^/]+\/pdf\/?$/i.test(req.path)) {
    next(); return;
  }
  if (!req.user || !["owner", "admin", "cashier", "service_advisor", "parts_manager"].includes(req.user.role)) {
    res.status(403).json({ error: "You don't have permission to access invoices." });
    return;
  }
  next();
});

async function resolveTenant(slug: string) {
  return getCachedTenantBySlug(slug);
}

/**
 * Sensitive financial mutations (voiding invoices, recording/deleting
 * payments, deleting invoices) are restricted to billing-capable roles.
 * Returns true if allowed, false if a 403 was already sent.
 */
const FINANCE_MUTATION_ROLES = ["owner", "admin", "cashier"];
function assertFinanceRole(req: AuthRequest, res: any): boolean {
  const role = req.user?.role;
  if (!role || !FINANCE_MUTATION_ROLES.includes(role)) {
    res.status(403).json({ error: "You don't have permission to perform this financial action." });
    return false;
  }
  return true;
}

/** Default VAT % from the tenant's Sales Settings (falls back to 5.00). */
async function tenantDefaultTaxRate(tenantId: string): Promise<string> {
  const [s] = await db
    .select({ pct: tenantSettingsTable.default_tax_pct })
    .from(tenantSettingsTable)
    .where(eq(tenantSettingsTable.tenant_id, tenantId))
    .limit(1);
  return s?.pct ?? "5.00";
}

/* ─── recalculate invoice totals ─────────────────────────────────────────── */
type InvoiceExecutor = Pick<typeof db, "select" | "insert" | "delete" | "update">;
const defaultInvoiceDb = db;

async function recalcInvoice(invoiceId: string, db: InvoiceExecutor = defaultInvoiceDb) {
  const lines = await db
    .select({ line_total: invoiceLineItemsTable.line_total })
    .from(invoiceLineItemsTable)
    .where(eq(invoiceLineItemsTable.invoice_id, invoiceId));

  const subtotal = lines.reduce((s, l) => s + parseFloat(l.line_total), 0);

  const [inv] = await db
    .select({ discount: invoicesTable.discount, tax_rate: invoicesTable.tax_rate })
    .from(invoicesTable)
    .where(eq(invoicesTable.id, invoiceId))
    .limit(1);

  if (!inv) return;

  const discountAmount = parseFloat(inv.discount ?? "0");
  const taxRate        = parseFloat(inv.tax_rate ?? "5");
  const taxable        = Math.max(0, subtotal - discountAmount);
  const tax_amount     = +(taxable * taxRate / 100).toFixed(2);
  const total          = +(taxable + tax_amount).toFixed(2);

  await db.update(invoicesTable)
    .set({
      subtotal:   subtotal.toFixed(2),
      tax_amount: tax_amount.toFixed(2),
      total:      total.toFixed(2),
      updated_at: new Date(),
    })
    .where(eq(invoicesTable.id, invoiceId));
}

/* ─── recalculate paid amount ────────────────────────────────────────────── */
async function recalcPaid(invoiceId: string) {
  const payments = await db
    .select({ amount: paymentsTable.amount })
    .from(paymentsTable)
    .where(eq(paymentsTable.invoice_id, invoiceId));

  const paid = payments.reduce((s, p) => s + parseFloat(p.amount), 0);

  const [inv] = await db
    .select({ total: invoicesTable.total, job_id: invoicesTable.job_id, advance_from_quotation: invoicesTable.advance_from_quotation })
    .from(invoicesTable)
    .where(eq(invoicesTable.id, invoiceId))
    .limit(1);
  if (!inv) return;

  const total = parseFloat(inv.total ?? "0");
  const advance = parseFloat(inv.advance_from_quotation ?? "0");
  const netDue = Math.max(0, total - advance);
  const status = paid <= 0
    ? undefined
    : paid >= netDue
    ? "paid"
    : "partial";

  await db.update(invoicesTable)
    .set({
      paid_amount: paid.toFixed(2),
      ...(status ? { status, paid_at: status === "paid" ? new Date() : undefined } : {}),
      updated_at: new Date(),
    })
    .where(eq(invoicesTable.id, invoiceId));

  if (status === "paid" && inv.job_id) await advanceJobAfterInvoicePaid(inv.job_id);
}

/* ─── sync invoice line items from quotation ─────────────────────────────── */
export async function syncInvoiceFromQuotation(invoiceId: string, quotationId: string, db: InvoiceExecutor = defaultInvoiceDb) {
  // Validate both sides before copying any lines (also protects legacy bad links).
  const [linked] = await db.select({ id: quotationsTable.id }).from(quotationsTable)
    .innerJoin(invoicesTable, and(eq(invoicesTable.id, invoiceId), eq(invoicesTable.tenant_id, quotationsTable.tenant_id)))
    .where(eq(quotationsTable.id, quotationId)).limit(1);
  if (!linked) throw new Error("Linked quotation not found");
  const quoteLines = await db
    .select()
    .from(quoteLineItemsTable)
    .where(eq(quoteLineItemsTable.quotation_id, quotationId))
    .orderBy(quoteLineItemsTable.sort_order);

  await db.delete(invoiceLineItemsTable).where(eq(invoiceLineItemsTable.invoice_id, invoiceId));

  let lineOrder = 0;
  for (const l of quoteLines) {
    await db.insert(invoiceLineItemsTable).values({
      invoice_id:  invoiceId,
      sort_order:  lineOrder++,
      description: l.description,
      type:        l.type ?? "labour",
      part_number: l.part_number ?? null,
      catalog_item_id: (l as any).catalog_item_id ?? null,
      notes:       (l as any).notes ?? null,
      qty:         l.qty,
      unit_price:  l.unit_price,
      discount:    l.discount ?? "0.00",
      line_total:  l.line_total,
    });
  }

  await recalcInvoice(invoiceId, db);
}

export async function syncDraftInvoicesForQuotation(quotationId: string) {
  const syncableInvoices = await db
    .select({ id: invoicesTable.id })
    .from(invoicesTable)
    .where(and(
      eq(invoicesTable.quotation_id, quotationId),
      inArray(invoicesTable.status, ["draft", "sent"]),
    ));

  for (const inv of syncableInvoices) {
    await syncInvoiceFromQuotation(inv.id, quotationId);
  }
}

/** Job parts with the line type taken from their catalog item (custom lines are parts). */
async function jobPartsWithType(jobId: string, tenantId: string, db: InvoiceExecutor = defaultInvoiceDb) {
  const rows = await db
    .select({ part: jobPartsTable, catalogType: catalogItemsTable.type })
    .from(jobPartsTable)
    .leftJoin(catalogItemsTable, and(eq(catalogItemsTable.id, jobPartsTable.catalog_item_id), eq(catalogItemsTable.tenant_id, tenantId)))
    .where(and(eq(jobPartsTable.job_id, jobId), eq(jobPartsTable.tenant_id, tenantId)))
    .orderBy(jobPartsTable.sort_order);
  return rows.map(({ part, catalogType }) => ({ ...part, line_type: catalogType ?? "part" }));
}

async function syncInvoiceFromJobParts(invoiceId: string, jobId: string, tenantId: string, db: InvoiceExecutor = defaultInvoiceDb) {
  const parts = await jobPartsWithType(jobId, tenantId, db);

  await db.delete(invoiceLineItemsTable).where(eq(invoiceLineItemsTable.invoice_id, invoiceId));

  let lineOrder = 0;
  for (const p of parts) {
    await db.insert(invoiceLineItemsTable).values({
      invoice_id:  invoiceId,
      sort_order:  lineOrder++,
      description: p.description,
      type:        p.line_type,
      part_number: p.part_number ?? null,
      qty:         p.qty,
      unit_price:  p.unit_price,
      line_total:  parseFloat(p.line_total).toFixed(2),
    });
  }

  await recalcInvoice(invoiceId, db);
}

export async function syncDraftInvoicesForJob(jobId: string, tenantId: string, db: InvoiceExecutor = defaultInvoiceDb) {
  const syncableInvoices = await db
    .select({ id: invoicesTable.id, quotation_id: invoicesTable.quotation_id })
    .from(invoicesTable)
    .where(and(
      eq(invoicesTable.job_id, jobId),
      eq(invoicesTable.tenant_id, tenantId),
      inArray(invoicesTable.status, ["draft", "sent"]),
    ));

  for (const inv of syncableInvoices) {
    // Invoices linked to an approved quotation must mirror the quotation,
    // not the job-parts list.
    if (inv.quotation_id) {
      const [qt] = await db.select({ status: quotationsTable.status })
        .from(quotationsTable)
        .where(and(eq(quotationsTable.id, inv.quotation_id), eq(quotationsTable.tenant_id, tenantId)))
        .limit(1);
      if (qt?.status === "approved") {
        await syncInvoiceFromQuotation(inv.id, inv.quotation_id, db);
        continue;
      }
    }
    await syncInvoiceFromJobParts(inv.id, jobId, tenantId, db);
  }
}

/* ─── next sequence ──────────────────────────────────────────────────────── */
// NOTE: max(seq)+1 is racy under concurrency. Every insert that assigns seq
// must go through retryOnSeqConflict(), which retries on the
// invoices_tenant_seq_uq (tenant_id, seq) unique-constraint violation.
async function nextSeq(tenantId: string, tx: SeqTx | typeof db = db) {
  const [r] = await tx
    .select({ max: sql<number>`coalesce(max(${invoicesTable.seq}), 0)` })
    .from(invoicesTable)
    .where(eq(invoicesTable.tenant_id, tenantId));
  return (r?.max ?? 0) + 1;
}

function makeRef(seq: number) {
  const year = new Date().getFullYear();
  return `INV-${year}-${String(seq).padStart(4, "0")}`;
}

// APP_URL (https://www.ceeda.me in production) must take priority — the bare
// ceeda.me domain is not served, and REPLIT_DOMAINS is unreliable for prod URLs.
function stripeReturnBase(): string {
  return process.env.APP_URL
    ?? (process.env.REPLIT_DEV_DOMAIN
      ? `https://${process.env.REPLIT_DEV_DOMAIN}`
      : "https://www.ceeda.me");
}

async function createStripePaymentLink(opts: {
  invoiceId: string;
  invoiceRef: string;
  totalCents: number;
  currency: string;
  tenantId: string;
  customerName?: string;
  customerEmail?: string;
  existingSessionId?: string | null;
}): Promise<{ url: string; sessionId: string } | null> {
  const receiptToken = createPaymentReceiptToken("invoice", opts.invoiceId, opts.tenantId);
  return createWorkshopInvoiceLink({
    ...opts, receiptUrl: `${stripeReturnBase()}/api/payment-success/${opts.invoiceId}?doc_token=${encodeURIComponent(receiptToken)}`,
  });
}

/* ──────────────────────────────────────────────────────────────────────────
   GET /invoices/stats
─────────────────────────────────────────────────────────────────────────── */
router.get("/stats", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const rows = await db
      .select({ status: invoicesTable.status, total: invoicesTable.total, paid_amount: invoicesTable.paid_amount, advance_from_quotation: invoicesTable.advance_from_quotation })
      .from(invoicesTable)
      .where(and(eq(invoicesTable.tenant_id, tenant.id)));

    const stats = { draft: 0, sent: 0, partial: 0, paid: 0, overdue: 0, void: 0,
      total_outstanding: 0, total_paid: 0 };
    for (const r of rows) {
      const key = r.status as keyof typeof stats;
      if (typeof stats[key] === "number") (stats[key] as number)++;
      const amt  = parseFloat(r.total ?? "0");
      const paid = parseFloat(r.paid_amount ?? "0");
      const adv  = parseFloat(r.advance_from_quotation ?? "0");
      if (r.status === "paid") stats.total_paid += amt;
      else if (r.status !== "void") stats.total_outstanding += Math.max(0, amt - adv - paid);
    }

    return res.json({ stats });
  } catch (err) {
    console.error("GET /invoices/stats", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ──────────────────────────────────────────────────────────────────────────
   GET /invoices
─────────────────────────────────────────────────────────────────────────── */
router.get("/", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const statusFilter = req.query.status as string | undefined;
    const search       = req.query.search as string | undefined;
    const limit        = Math.min(parseInt(req.query.limit as string) || 50, 200);
    const offset       = parseInt(req.query.offset as string) || 0;

    const client  = clientsTable;
    const cashier = usersTable;

    const conditions = [eq(invoicesTable.tenant_id, tenant.id)];
    if (statusFilter && statusFilter !== "all") conditions.push(eq(invoicesTable.status, statusFilter as any));
    if (search) {
      conditions.push(or(
        ilike(invoicesTable.ref, `%${search}%`),
        ilike(client.name, `%${search}%`),
        ilike(client.phone, `%${search}%`),
      )!);
    }

    const rows = await db
      .select({
        id:           invoicesTable.id,
        ref:          invoicesTable.ref,
        seq:          invoicesTable.seq,
        status:       invoicesTable.status,
        subtotal:     invoicesTable.subtotal,
        discount:     invoicesTable.discount,
        tax_amount:   invoicesTable.tax_amount,
        total:        invoicesTable.total,
        paid_amount:  invoicesTable.paid_amount,
        tax_rate:     invoicesTable.tax_rate,
        due_at:       invoicesTable.due_at,
        sent_at:      invoicesTable.sent_at,
        paid_at:      invoicesTable.paid_at,
        notes:        invoicesTable.notes,
        created_at:   invoicesTable.created_at,
        client_id:    invoicesTable.client_id,
        client_name:  client.name,
        client_phone: client.phone,
        job_id:       invoicesTable.job_id,
        cashier_name: cashier.name,
      })
      .from(invoicesTable)
      .leftJoin(client,  and(eq(invoicesTable.client_id, client.id), eq(client.tenant_id, invoicesTable.tenant_id)))
      .leftJoin(cashier, eq(invoicesTable.cashier_id, cashier.id))
      .where(and(...conditions))
      .orderBy(desc(invoicesTable.created_at))
      .limit(limit)
      .offset(offset);

    // Attach payment methods used on each invoice (for the "Payment" column)
    const ids = rows.map(r => r.id);
    const pmtRows = ids.length
      ? await db
          .select({ invoice_id: paymentsTable.invoice_id, method: paymentsTable.method, paid_at: paymentsTable.paid_at })
          .from(paymentsTable)
          .where(inArray(paymentsTable.invoice_id, ids))
          .orderBy(asc(paymentsTable.paid_at))
      : [];
    const methodsByInvoice = new Map<string, string[]>();
    for (const p of pmtRows) {
      const arr = methodsByInvoice.get(p.invoice_id) ?? [];
      if (!arr.includes(p.method)) arr.push(p.method);
      methodsByInvoice.set(p.invoice_id, arr);
    }

    return res.json({ data: rows.map(r => ({ ...r, payment_methods: methodsByInvoice.get(r.id) ?? [] })) });
  } catch (err) {
    console.error("GET /invoices", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ──────────────────────────────────────────────────────────────────────────
   POST /invoices/from-job/:jobId  —  create invoice from completed job
─────────────────────────────────────────────────────────────────────────── */
router.post("/from-job/:jobId", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const [job] = await db
      .select()
      .from(jobsTable)
      .where(and(eq(jobsTable.id, req.params.jobId), eq(jobsTable.tenant_id, tenant.id)))
      .limit(1);
    if (!job) return res.status(404).json({ error: "Job not found" });
    if (job.type === "express_job" && !["completed","invoiced","paid"].includes(job.status)) {
      return res.status(409).json({error:"Complete the Express work before creating an invoice."});
    }
    let expressSummary: string | null = null;
    if (job.type === "express_job") {
      const [s] = await db.select({ note: jobNotesTable.note }).from(jobNotesTable)
        .where(and(eq(jobNotesTable.job_id, job.id), eq(jobNotesTable.tenant_id, tenant.id), eq(jobNotesTable.type, "work_summary"))).limit(1);
      if (!s?.note.trim()) return res.status(409).json({ error: "Add the work summary before creating the invoice.", code: "work_summary_required" });
      expressSummary = s.note.trim();
    }

    const taxRate = (req.body as any).tax_rate !== undefined
      ? parseFloat((req.body as any).tax_rate)
      : parseFloat(await tenantDefaultTaxRate(tenant.id));

    const techNotes = await db
      .select({ note: jobNotesTable.note, created_at: jobNotesTable.created_at })
      .from(jobNotesTable)
      .where(and(eq(jobNotesTable.job_id, job.id), eq(jobNotesTable.tenant_id, tenant.id), eq(jobNotesTable.type, "technician")))
      .orderBy(asc(jobNotesTable.created_at));

    const reportNotes = await db
      .select({ note: jobNotesTable.note, created_at: jobNotesTable.created_at })
      .from(jobNotesTable)
      .where(and(eq(jobNotesTable.job_id, job.id), eq(jobNotesTable.tenant_id, tenant.id), eq(jobNotesTable.type, "report")))
      .orderBy(asc(jobNotesTable.created_at));

    const allNotes: string[] = [];
    // Express invoices carry only the customer-facing work summary, not internal notes.
    if (expressSummary) allNotes.push(expressSummary);
    else if (techNotes.length > 0) allNotes.push(...techNotes.map(n => n.note));
    if (job.type !== "express_job" && reportNotes.length > 0) {
      allNotes.push("--- Job Report ---");
      allNotes.push(...reportNotes.map(n => n.note));
    }

    const notesText = (req.body as any).notes
      ?? (allNotes.length > 0 ? allNotes.join("\n") : null);

    let advanceFromQuotation = "0.00";
    let approvedQuotation: { discount: string | null; tax_rate: string | null } | null = null;
    // Capture discount/tax_rate from any linked quotation regardless of approval status,
    // so the fallback line-item path also inherits the correct header discount.
    let quotationDiscount: string | null = null;
    let quotationTaxRate: string | null = null;
    const invalidLink = await invalidTenantReference(tenant.id, {
      client_id: job.client_id, vehicle_id: job.vehicle_id, quotation_id: job.quotation_id,
    });
    if (invalidLink) return res.status(400).json({ error: `Invalid ${invalidLink} for this workshop` });
    if (job.quotation_id) {
      const [qt] = await db.select({
        advance_type: quotationsTable.advance_type,
        advance_amount: quotationsTable.advance_amount,
        advance_paid: quotationsTable.advance_paid,
        status: quotationsTable.status,
        discount: quotationsTable.discount,
        tax_rate: quotationsTable.tax_rate,
      }).from(quotationsTable).where(and(eq(quotationsTable.id, job.quotation_id), eq(quotationsTable.tenant_id, tenant.id))).limit(1);
      if (qt && qt.advance_paid === "true" && qt.advance_amount) {
        advanceFromQuotation = qt.advance_amount;
      }
      if (qt) {
        quotationDiscount = qt.discount;
        quotationTaxRate = qt.tax_rate;
      }
      if (qt?.status === "approved") {
        approvedQuotation = { discount: qt.discount, tax_rate: qt.tax_rate };
      }
    }

    const inv = await retryOnSeqConflict(() => withTenantSeqLock(tenant.id, async (tx) => {
      const seq = await nextSeq(tenant.id, tx);
      const ref = makeRef(seq);
      const [row] = await tx.insert(invoicesTable).values({
        tenant_id:    tenant.id,
        seq,
        ref,
        job_id:       job.id,
        quotation_id: job.quotation_id ?? undefined,
        client_id:    job.client_id ?? undefined,
        vehicle_id:   job.vehicle_id ?? undefined,
        status:       "draft",
        tax_rate:     approvedQuotation?.tax_rate ?? quotationTaxRate ?? taxRate.toFixed(2),
        discount:     approvedQuotation?.discount ?? quotationDiscount ?? undefined,
        notes:        notesText,
        due_at:       (req.body as any).due_at ? new Date((req.body as any).due_at) : null,
        advance_from_quotation: advanceFromQuotation,
      }).returning();
      return row;
    }));

    // Line-item source priority:
    // 1. Approved quotation — the invoice must mirror what the customer
    //    approved (line items, line discounts, header discount, tax rate).
    // 2. Job parts (Quick Repair / jobs without an approved quotation).
    // 3. Quotation lines as fallback when no job parts exist.
    let lineOrder = 0;
    const jobParts = await jobPartsWithType(job.id, tenant.id);

    if (approvedQuotation && job.quotation_id) {
      await syncInvoiceFromQuotation(inv.id, job.quotation_id);
    } else if (jobParts.length > 0) {
      for (const p of jobParts) {
        await db.insert(invoiceLineItemsTable).values({
          invoice_id:  inv.id,
          sort_order:  lineOrder++,
          description: p.description,
          type:        p.line_type,
          part_number: p.part_number ?? null,
          qty:         p.qty,
          unit_price:  p.unit_price,
          line_total:  parseFloat(p.line_total).toFixed(2),
        });
      }
    } else if (job.quotation_id) {
      // No job parts — fall back to quotation line items
      const quoteLines = await db
        .select()
        .from(quoteLineItemsTable)
        .where(eq(quoteLineItemsTable.quotation_id, job.quotation_id))
        .orderBy(quoteLineItemsTable.sort_order);

      for (const l of quoteLines) {
        await db.insert(invoiceLineItemsTable).values({
          invoice_id:  inv.id,
          sort_order:  lineOrder++,
          description: l.description,
          type:        l.type ?? "labour",
          part_number: l.part_number ?? null,
          qty:         l.qty,
          unit_price:  l.unit_price,
          discount:    l.discount ?? "0.00",
          line_total:  l.line_total,
        });
      }
    }

    await recalcInvoice(inv.id);
    const [recalced] = await db.select().from(invoicesTable).where(eq(invoicesTable.id, inv.id)).limit(1);

    const [client] = job.client_id
      ? await db.select({ name: clientsTable.name, email: clientsTable.email })
          .from(clientsTable).where(and(eq(clientsTable.id, job.client_id), eq(clientsTable.tenant_id, tenant.id))).limit(1)
      : [null];

    const balance = invoiceBalance(recalced ?? {});
    const totalCents = balance.cents;
    const tenantCurrency = tenant.currency ?? "AED";

    if (balance.payable) {
      const paymentResult = await createStripePaymentLink({
        invoiceId: inv.id,
        invoiceRef: inv.ref,
        totalCents,
        currency: tenantCurrency,
        tenantId: tenant.id,
        customerName: client?.name ?? undefined,
        customerEmail: client?.email ?? undefined,
      });

      if (paymentResult) {
        await db.update(invoicesTable).set({
          stripe_payment_url: paymentResult.url,
          stripe_session_id: paymentResult.sessionId,
          updated_at: new Date(),
        }).where(eq(invoicesTable.id, inv.id));
      }
    }

    const [fresh] = await db.select().from(invoicesTable).where(eq(invoicesTable.id, inv.id)).limit(1);

    return res.status(201).json({ invoice: fresh });
  } catch (err) {
    console.error("POST /invoices/from-job/:jobId", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ──────────────────────────────────────────────────────────────────────────
   GET /invoices/:id
─────────────────────────────────────────────────────────────────────────── */
router.get("/:id", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const invCashier = alias(usersTable, "inv_cashier");
    const pmtCashier = alias(usersTable, "pmt_cashier");

    const [inv] = await db
      .select({
        id:           invoicesTable.id,
        ref:          invoicesTable.ref,
        seq:          invoicesTable.seq,
        status:       invoicesTable.status,
        subtotal:     invoicesTable.subtotal,
        discount:     invoicesTable.discount,
        tax_rate:     invoicesTable.tax_rate,
        tax_amount:   invoicesTable.tax_amount,
        total:        invoicesTable.total,
        paid_amount:  invoicesTable.paid_amount,
        advance_from_quotation: invoicesTable.advance_from_quotation,
        notes:        invoicesTable.notes,
        due_at:       invoicesTable.due_at,
        sent_at:      invoicesTable.sent_at,
        paid_at:      invoicesTable.paid_at,
        voided_at:    invoicesTable.voided_at,
        created_at:   invoicesTable.created_at,
        updated_at:   invoicesTable.updated_at,
        client_id:    invoicesTable.client_id,
        client_name:  clientsTable.name,
        client_phone: clientsTable.phone,
        client_email: clientsTable.email,
        vehicle_id:   invoicesTable.vehicle_id,
        plate_number: vehiclesTable.plate,
        make:         vehiclesTable.make,
        model:        vehiclesTable.model,
        year:         vehiclesTable.year,
        job_id:       invoicesTable.job_id,
        quotation_id: invoicesTable.quotation_id,
        cashier_id:   invoicesTable.cashier_id,
        cashier_name: invCashier.name,
      })
      .from(invoicesTable)
      .leftJoin(clientsTable, and(eq(invoicesTable.client_id, clientsTable.id), eq(clientsTable.tenant_id, invoicesTable.tenant_id)))
      .leftJoin(vehiclesTable, and(eq(invoicesTable.vehicle_id, vehiclesTable.id), eq(vehiclesTable.tenant_id, invoicesTable.tenant_id)))
      .leftJoin(invCashier,   eq(invoicesTable.cashier_id, invCashier.id))
      .where(and(eq(invoicesTable.id, req.params.id), eq(invoicesTable.tenant_id, tenant.id)))
      .limit(1);

    if (!inv) return res.status(404).json({ error: "Invoice not found" });

    const lineItems = await db
      .select()
      .from(invoiceLineItemsTable)
      .where(eq(invoiceLineItemsTable.invoice_id, inv.id))
      .orderBy(invoiceLineItemsTable.sort_order);

    const payments = await db
      .select({
        id:           paymentsTable.id,
        method:       paymentsTable.method,
        amount:       paymentsTable.amount,
        reference:    paymentsTable.reference,
        notes:        paymentsTable.notes,
        paid_at:      paymentsTable.paid_at,
        created_at:   paymentsTable.created_at,
        cashier_name: pmtCashier.name,
      })
      .from(paymentsTable)
      .leftJoin(pmtCashier, eq(paymentsTable.created_by, pmtCashier.id))
      .where(eq(paymentsTable.invoice_id, inv.id))
      .orderBy(desc(paymentsTable.paid_at));

    let jobReport: { note: string; created_at: Date }[] = [];
    if (inv.job_id) {
      jobReport = await db
        .select({ note: jobNotesTable.note, created_at: jobNotesTable.created_at })
        .from(jobNotesTable)
        .where(and(eq(jobNotesTable.job_id, inv.job_id), eq(jobNotesTable.tenant_id, tenant.id), eq(jobNotesTable.type, "report"),
          sql`NOT EXISTS (SELECT 1 FROM jobs j WHERE j.id=${inv.job_id} AND j.tenant_id=${tenant.id} AND j.type='express_job')`))
        .orderBy(asc(jobNotesTable.created_at));
    }

    const needs_sync = await checkInvoiceNeedsSync(inv, tenant.id);
    return res.json({ invoice: { ...inv, needs_sync }, lineItems, payments, jobReport });
  } catch (err) {
    console.error("GET /invoices/:id", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ──────────────────────────────────────────────────────────────────────────
   GET /invoices/:id/pdf-token — issue a short-lived signed token (requires auth)
─────────────────────────────────────────────────────────────────────────── */
router.get("/:id/pdf-token", async (req: AuthRequest, res) => {
  try {
    const tenant = req.tenant;
    if (!tenant) return res.status(401).json({ error: "Not authenticated." });

    const [inv] = await db
      .select({ id: invoicesTable.id })
      .from(invoicesTable)
      .where(and(eq(invoicesTable.id, req.params.id), eq(invoicesTable.tenant_id, tenant.id)))
      .limit(1);
    if (!inv) return res.status(404).json({ error: "Invoice not found." });

    return res.json({ token: createDocToken("invoice", inv.id, tenant.id) });
  } catch (err) {
    console.error("GET /invoices/:id/pdf-token", err);
    return res.status(500).json({ error: "Internal server error." });
  }
});

/* ──────────────────────────────────────────────────────────────────────────
   GET /invoices/:id/pdf   — printable invoice page (requires signed doc token)
─────────────────────────────────────────────────────────────────────────── */
router.get("/:id/pdf", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).send("Tenant not found");

    const rawToken = req.query.doc_token as string | undefined;
    if (!verifyDocToken(rawToken, "invoice", req.params.id, tenant.id)) {
      return res.status(403).send("Access denied. This link has expired or is invalid.");
    }

    const [inv] = await db
      .select()
      .from(invoicesTable)
      .where(and(eq(invoicesTable.id, req.params.id), eq(invoicesTable.tenant_id, tenant.id)))
      .limit(1);
    if (!inv) return res.status(404).send("Invoice not found");

    const [client] = inv.client_id
      ? await db.select({ name: clientsTable.name, phone: clientsTable.phone, email: clientsTable.email })
          .from(clientsTable).where(and(eq(clientsTable.id, inv.client_id), eq(clientsTable.tenant_id, tenant.id))).limit(1)
      : [null];

    const [vehicle] = inv.vehicle_id
      ? await db.select({ plate: vehiclesTable.plate, make: vehiclesTable.make, model: vehiclesTable.model, year: vehiclesTable.year, vin: vehiclesTable.vin })
          .from(vehiclesTable).where(and(eq(vehiclesTable.id, inv.vehicle_id), eq(vehiclesTable.tenant_id, tenant.id))).limit(1)
      : [null];

    const lineItems = await db.select().from(invoiceLineItemsTable)
      .where(eq(invoiceLineItemsTable.invoice_id, inv.id))
      .orderBy(invoiceLineItemsTable.sort_order);

    const payments = await db.select().from(paymentsTable)
      .where(eq(paymentsTable.invoice_id, inv.id));
    const totalPaid = payments.reduce((s, p) => s + parseFloat(p.amount ?? "0"), 0);

    // Same document the customer receives by email: invoice page, then the approved report page.
    const completionReport = inv.job_id ? await approvedInvoiceReport(tenant.id, inv.job_id) : undefined;
    const identity = await getDocumentIdentity(tenant, inv.created_by ?? inv.cashier_id);
    try {
      const pdf = await invoiceAttachment({
        shop: { name: tenant.name ?? "Workshop", address: tenant.address, phone: tenant.phone, email: identity.email, vatNumber: tenant.vat_number, logoUrl: tenant.logo_url, tenantId: tenant.id },
        preparedByName: identity.preparedByName,
        ref: inv.ref, status: inv.status ?? "draft", date: inv.created_at, dueDate: inv.due_at,
        customer: client ?? {},
        vehicle: vehicle ? [vehicle.make, vehicle.model, vehicle.plate].filter(Boolean).join(" ") : undefined,
        vehicleDetails: vehicle ? { description: [vehicle.make, vehicle.model, vehicle.year].filter(Boolean).join(" "), plate: vehicle.plate, vin: vehicle.vin } : undefined,
        currency: tenant.currency ?? "AED",
        lines: lineItems.map(l => ({ description: l.description, type: l.type ?? "", qty: String(l.qty), unit_price: String(l.unit_price), discount: String(l.discount ?? "0"), line_total: String(l.line_total) })),
        subtotal: inv.subtotal ?? "0", discount: inv.discount ?? "0", taxRate: inv.tax_rate ?? "0",
        taxAmount: inv.tax_amount ?? "0", total: inv.total ?? "0", paid: String(totalPaid),
        advance: inv.advance_from_quotation ?? "0", notes: inv.notes,
        report: completionReport ? { report: completionReport.report, context: completionReport.report.context, body: completionReport.body, images: completionReport.images } : undefined,
      });
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="Invoice-${inv.ref.replace(/[^a-zA-Z0-9_-]/g, "-")}.pdf"`);
      res.setHeader("Cache-Control", "private, no-store");
      return res.send(pdf);
    } catch (error) {
      if (error instanceof InvoiceAttachmentError) return res.status(422).send(error.message);
      throw error;
    }
  } catch (err) {
    console.error("GET /invoices/:id/pdf", err);
    return res.status(500).send("Something went wrong");
  }
});

/* ──────────────────────────────────────────────────────────────────────────
   POST /invoices   — create blank invoice
─────────────────────────────────────────────────────────────────────────── */
router.post("/", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const { client_id, vehicle_id, job_id, quotation_id, tax_rate, due_at, notes } = req.body as Record<string, string>;

    const invalidLink = await invalidTenantReference(tenant.id, { client_id, vehicle_id, job_id, quotation_id });
    if (invalidLink) return res.status(400).json({ error: `Invalid ${invalidLink} for this workshop` });

    const inv = await retryOnSeqConflict(() => withTenantSeqLock(tenant.id, async (tx) => {
      const seq = await nextSeq(tenant.id, tx);
      const ref = makeRef(seq);
      const [row] = await tx.insert(invoicesTable).values({
        tenant_id:    tenant.id,
        seq,
        ref,
        client_id:    client_id    ?? null,
        vehicle_id:   vehicle_id   ?? null,
        job_id:       job_id       ?? null,
        quotation_id: quotation_id ?? null,
        tax_rate:     tax_rate     ?? await tenantDefaultTaxRate(tenant.id),
        due_at:       due_at ? new Date(due_at) : null,
        notes:        notes ?? null,
        status:       "draft",
      }).returning();
      return row;
    }));

    return res.status(201).json({ invoice: inv });
  } catch (err) {
    console.error("POST /invoices", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ──────────────────────────────────────────────────────────────────────────
   PUT /invoices/:id
─────────────────────────────────────────────────────────────────────────── */
router.put("/:id", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const { notes, due_at, discount, tax_rate, client_id, vehicle_id } = req.body as Record<string, string>;

    const [existing] = await db.select({ id: invoicesTable.id }).from(invoicesTable)
      .where(and(eq(invoicesTable.id, req.params.id), eq(invoicesTable.tenant_id, tenant.id))).limit(1);
    if (!existing) return res.status(404).json({ error: "Invoice not found" });
    const invalidLink = await invalidTenantReference(tenant.id, { client_id, vehicle_id });
    if (invalidLink) return res.status(400).json({ error: `Invalid ${invalidLink} for this workshop` });

    await db.update(invoicesTable)
      .set({
        notes:      notes      ?? undefined,
        due_at:     due_at     ? new Date(due_at) : undefined,
        discount:   discount   ?? undefined,
        tax_rate:   tax_rate   ?? undefined,
        client_id:  client_id  ?? undefined,
        vehicle_id: vehicle_id ?? undefined,
        updated_at: new Date(),
      })
      .where(and(eq(invoicesTable.id, req.params.id), eq(invoicesTable.tenant_id, tenant.id)));

    await recalcInvoice(req.params.id);
    const [fresh] = await db.select().from(invoicesTable)
      .where(and(eq(invoicesTable.id, req.params.id), eq(invoicesTable.tenant_id, tenant.id))).limit(1);
    return res.json({ invoice: fresh });
  } catch (err) {
    console.error("PUT /invoices/:id", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ──────────────────────────────────────────────────────────────────────────
   POST /invoices/:id/sync-from-quotation
─────────────────────────────────────────────────────────────────────────── */
router.post("/:id/sync-from-quotation", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const [inv] = await db.select().from(invoicesTable)
      .where(and(eq(invoicesTable.id, req.params.id), eq(invoicesTable.tenant_id, tenant.id)))
      .limit(1);
    if (!inv) return res.status(404).json({ error: "Invoice not found" });
    if (!inv.quotation_id) return res.status(400).json({ error: "Invoice has no linked quotation" });
    if (inv.status !== "draft") return res.status(400).json({ error: "Can only sync draft invoices" });
    if (await invalidTenantReference(tenant.id, { quotation_id: inv.quotation_id })) {
      return res.status(400).json({ error: "Invalid quotation_id for this workshop" });
    }

    await syncInvoiceFromQuotation(inv.id, inv.quotation_id);
    const [fresh] = await db.select().from(invoicesTable).where(eq(invoicesTable.id, inv.id)).limit(1);

    const lineItems = await db.select().from(invoiceLineItemsTable)
      .where(eq(invoiceLineItemsTable.invoice_id, inv.id))
      .orderBy(invoiceLineItemsTable.sort_order);

    return res.json({ invoice: { ...fresh, lineItems } });
  } catch (err) {
    console.error("POST /invoices/:id/sync-from-quotation", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ──────────────────────────────────────────────────────────────────────────
   POST /invoices/:id/sync  —  re-sync line items from quotation / job parts
─────────────────────────────────────────────────────────────────────────── */
router.post("/:id/sync", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const [inv] = await db
      .select()
      .from(invoicesTable)
      .where(and(eq(invoicesTable.id, req.params.id), eq(invoicesTable.tenant_id, tenant.id)))
      .limit(1);

    if (!inv) return res.status(404).json({ error: "Invoice not found" });

    if (["paid", "void"].includes(inv.status)) {
      return res.status(400).json({ error: "Cannot sync a paid or voided invoice" });
    }
    if (await invalidTenantReference(tenant.id, { quotation_id: inv.quotation_id, job_id: inv.job_id })) {
      return res.status(400).json({ error: "Invalid invoice link for this workshop" });
    }

    // Prefer job parts (actual work done) over quotation line items.
    // Fall back to quotation lines only when the job has no parts.
    if (inv.job_id) {
      const existingParts = await db
        .select({ id: jobPartsTable.id })
        .from(jobPartsTable)
        .where(and(eq(jobPartsTable.job_id, inv.job_id), eq(jobPartsTable.tenant_id, tenant.id)))
        .limit(1);
      if (existingParts.length > 0) {
        await syncInvoiceFromJobParts(inv.id, inv.job_id, tenant.id);
      } else if (inv.quotation_id) {
        await syncInvoiceFromQuotation(inv.id, inv.quotation_id);
      } else {
        return res.status(400).json({ error: "Invoice has no job parts or quotation lines to sync from" });
      }
    } else if (inv.quotation_id) {
      await syncInvoiceFromQuotation(inv.id, inv.quotation_id);
    } else {
      return res.status(400).json({ error: "Invoice is not linked to a quotation or job" });
    }

    const [fresh] = await db.select().from(invoicesTable).where(eq(invoicesTable.id, inv.id)).limit(1);
    const freshLines = await db
      .select()
      .from(invoiceLineItemsTable)
      .where(eq(invoiceLineItemsTable.invoice_id, inv.id))
      .orderBy(invoiceLineItemsTable.sort_order);

    return res.json({ invoice: fresh, lineItems: freshLines });
  } catch (err) {
    console.error("POST /invoices/:id/sync", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ──────────────────────────────────────────────────────────────────────────
   POST /invoices/:id/send
─────────────────────────────────────────────────────────────────────────── */
router.post("/:id/send", async (req, res) => {
  try {
    const channels = selectedChannels(req.body);
    if (!channels) return res.status(400).json({ error: 'Select channels as ["whatsapp", "email"]; at least one is required' });
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const [inv] = await db.select().from(invoicesTable)
      .where(and(eq(invoicesTable.id, req.params.id), eq(invoicesTable.tenant_id, tenant.id)))
      .limit(1);

    if (!inv) return res.status(404).json({ error: "Invoice not found" });
    if (inv.status === "void") return res.status(409).json({ error: "Void invoices cannot be sent" });
    if (inv.job_id) {
      // The customer receives the approved completion report with the invoice, so it must be approved first.
      const { rows: [gate] } = await db.execute(sql`
        SELECT j.type, r.status AS report_status,
          EXISTS (SELECT 1 FROM job_notes n WHERE n.tenant_id = ${tenant.id} AND n.job_id = j.id AND n.type = 'report') AS legacy_report
        FROM jobs j LEFT JOIN job_reports r ON r.tenant_id = j.tenant_id AND r.job_id = j.id
        WHERE j.tenant_id = ${tenant.id} AND j.id = ${inv.job_id}`) as { rows: { type: string | null; report_status: string | null; legacy_report: boolean }[] };
      const needsReport = gate && gate.type !== "express_job" && (gate.report_status
        ? gate.report_status !== "approved"
        : ["service_job", "express_job"].includes(gate.type ?? "") && !gate.legacy_report);
      if (needsReport) return res.status(409).json({ error: "Approve the Job Completion Report before sending the invoice.", code: "report_approval_required" });
    }
    const context = { tenantId: tenant.id, documentType: "invoice" as const, documentId: inv.id };

    const [client] = inv.client_id
      ? await db.select({ name: clientsTable.name, email: clientsTable.email, phone: clientsTable.phone, whatsapp: clientsTable.whatsapp })
          .from(clientsTable).where(and(eq(clientsTable.id, inv.client_id), eq(clientsTable.tenant_id, tenant.id))).limit(1)
      : [null];

    let emailResult = null;

    const lines = (await db.execute(sql`
      SELECT description, type, qty::text, unit_price::text, discount::text, line_total::text
      FROM invoice_line_items WHERE invoice_id = ${inv.id} ORDER BY sort_order
    `)).rows as { description: string; type: string; qty: string; unit_price: string; discount: string; line_total: string }[];

    let vehicleInfo: string | undefined;
    let vehicleDetails: { description: string; plate: string | null; vin: string | null } | undefined;
    if (inv.vehicle_id) {
      const [v] = await db.select({ make: vehiclesTable.make, model: vehiclesTable.model, plate: vehiclesTable.plate, vin: vehiclesTable.vin, year: vehiclesTable.year })
        .from(vehiclesTable).where(and(eq(vehiclesTable.id, inv.vehicle_id), eq(vehiclesTable.tenant_id, tenant.id))).limit(1);
      if (v) {
        vehicleInfo = [v.make, v.model, v.plate].filter(Boolean).join(" ");
        vehicleDetails = { description: [v.make, v.model, v.year].filter(Boolean).join(" "), plate: v.plate, vin: v.vin };
      }
    }

    const balance = invoiceBalance(inv);
    let paymentUrl: string | null = null;
    if (balance.payable) {
        const paymentResult = await createStripePaymentLink({
          invoiceId: inv.id,
          invoiceRef: inv.ref,
          totalCents: balance.cents,
          currency: tenant.currency ?? "AED",
          tenantId: tenant.id,
          customerName: client?.name ?? undefined,
          customerEmail: client?.email ?? undefined,
          existingSessionId: inv.stripe_session_id,
        });
        if (paymentResult) {
          await db.update(invoicesTable).set({
            stripe_payment_url: paymentResult.url,
            stripe_session_id: paymentResult.sessionId,
            updated_at: new Date(),
          }).where(eq(invoicesTable.id, inv.id));
          inv.stripe_payment_url = paymentResult.url;
          inv.stripe_session_id = paymentResult.sessionId;
          paymentUrl = paymentResult.url;
        }
    }

    let jobReportNotes: string[] = [];
    if (inv.job_id) {
      const rNotes = await db
        .select({ note: jobNotesTable.note })
        .from(jobNotesTable)
        .where(and(eq(jobNotesTable.job_id, inv.job_id), eq(jobNotesTable.tenant_id, tenant.id), eq(jobNotesTable.type, "report"),
          sql`NOT EXISTS (SELECT 1 FROM job_reports r WHERE r.tenant_id=${tenant.id} AND r.report_note_id=${jobNotesTable.id})`,
          sql`NOT EXISTS (SELECT 1 FROM jobs j WHERE j.id=${inv.job_id} AND j.tenant_id=${tenant.id} AND j.type='express_job')`))
        .orderBy(asc(jobNotesTable.created_at));
      jobReportNotes = rNotes.map(n => n.note);
    }

    if (channels.email && client?.email) {
      emailResult = await sendDocumentChannel(context, "email", client.email, async () => {
        const identity = await getDocumentIdentity(tenant, inv.created_by ?? inv.cashier_id);
      try {
      const completionReport = inv.job_id ? await approvedInvoiceReport(tenant.id, inv.job_id) : undefined;
      const payments = await db.select().from(paymentsTable).where(eq(paymentsTable.invoice_id, inv.id));
      const attachment = await invoiceAttachment({
        shop: { name: tenant.name, address: tenant.address, phone: tenant.phone, email: identity.email, vatNumber: tenant.vat_number, logoUrl: tenant.logo_url, tenantId: tenant.id },
        preparedByName: identity.preparedByName,
        ref: inv.ref, status: inv.status ?? "draft", date: inv.created_at, dueDate: inv.due_at,
        customer: client, vehicle: vehicleInfo, vehicleDetails, currency: tenant.currency ?? "AED", lines,
        subtotal: inv.subtotal ?? "0", discount: inv.discount ?? "0", taxRate: inv.tax_rate ?? "0",
        taxAmount: inv.tax_amount ?? "0", total: inv.total ?? "0",
        paid: String(payments.reduce((sum, p) => sum + Number(p.amount ?? "0"), 0)),
        advance: inv.advance_from_quotation ?? "0", notes: inv.notes,
        report: completionReport ? { report: completionReport.report, context: completionReport.report.context, body: completionReport.body, images: completionReport.images } : undefined,
      });
      const html = invoiceEmailHtml({
        preparedByName: identity.preparedByName,
        shopName: tenant.name,
        logoUrl: absoluteAssetUrl(tenant.logo_url),
        invoiceRef: inv.ref,
        clientName: client.name ?? "Customer",
        total: inv.total ?? "0",
        currency: tenant.currency ?? "AED",
        dueDate: inv.due_at?.toISOString() ?? null,
        subtotal: inv.subtotal ?? undefined,
        discount: inv.discount ?? undefined,
        taxRate: inv.tax_rate ?? undefined,
        taxAmount: inv.tax_amount ?? undefined,
        lineItems: lines,
        vehicleInfo,
        notes: inv.notes,
        paymentUrl,
        paymentStatus: balance.paid ? "paid" : "unpaid",
        paidAmount: inv.paid_amount ?? "0",
        jobReport: completionReport ? [completionReport.summary] : jobReportNotes.length ? [shortReportSummary(jobReportNotes.join(" "))] : undefined,
        advanceFromQuotation: inv.advance_from_quotation ?? undefined,
      });
      return sendEmail({
        to: client.email!,
        subject: `Invoice ${inv.ref} from ${tenant.name}`,
        attachments: [{ filename: `Invoice-${inv.ref.replace(/[^a-zA-Z0-9_-]/g, "-")}.pdf`, content: attachment }],
        html,
        tenantId: tenant.id,
        shopName: tenant.name,
      });
      } catch (error) {
        if (error instanceof InvoiceAttachmentError) return { success: false, reason: error.message };
        throw error;
      }
      });
    }

    let whatsappResult: Awaited<ReturnType<typeof sendDocumentChannel>> | null = null;
    if (channels.whatsapp && (client?.whatsapp || client?.phone)) {
      const smsBody = invoiceSmsBody({
        shopName: tenant.name,
        invoiceRef: inv.ref,
        clientName: client.name ?? "Customer",
        total: inv.total ?? "0",
        currency: tenant.currency ?? "AED",
        dueDate: inv.due_at?.toISOString() ?? null,
        paymentUrl,
        advanceFromQuotation: inv.advance_from_quotation ?? null,
      });
      const meta = {
          to: client.whatsapp || client.phone!,
        body: smsBody,
        template: buildCustomerWhatsApp("invoice", {
          shopName: tenant.name, reference: inv.ref, clientName: client.name ?? "Customer",
          total: inv.total ?? "0", currency: tenant.currency ?? "AED",
          balance: String(Math.max(0, Number(inv.total ?? 0) - Number(inv.paid_amount ?? 0) - Number(inv.advance_from_quotation ?? 0))),
          dueDate: inv.due_at?.toISOString() ?? null, paymentUrl,
        }).template,
        tenantId: tenant.id,
        event: "invoice" as const,
        clientId: inv.client_id,
        relatedType: "invoice" as const,
        relatedId: inv.id,
      };
        whatsappResult = await sendDocumentChannel(context, "whatsapp", meta.to, () => sendWhatsApp(meta));
    }

    if (channels.email && !emailResult) emailResult = await sendDocumentChannel(context, "email", null, async () => ({ success: false }));
    if (channels.whatsapp && !whatsappResult) whatsappResult = await sendDocumentChannel(context, "whatsapp", null, async () => ({ success: false }));
    if (emailResult?.success || whatsappResult?.success) {
      const [updated] = await db.update(invoicesTable).set({
        status: sql`CASE WHEN ${invoicesTable.status} = 'draft' THEN 'sent'::invoice_status ELSE ${invoicesTable.status} END`,
        sent_at: new Date(), updated_at: new Date(),
      }).where(and(eq(invoicesTable.id, inv.id), eq(invoicesTable.tenant_id, tenant.id))).returning();
      Object.assign(inv, updated);
    }
    return res.json({
      results: [whatsappResult, emailResult].filter(Boolean),
      invoice: inv, emailSent: emailResult?.success ?? false,
      whatsappSent: whatsappResult?.success ?? false,
      whatsappError: channels.whatsapp && !whatsappResult
        ? "Customer has no WhatsApp or phone number"
        : whatsappResult && !whatsappResult.success ? whatsappResult.reason : null,
    });
  } catch (err) {
    console.error("POST /invoices/:id/send", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/:id/sent-history", async (req, res) => {
  try {
    const tenant = await resolveTenant((req.query.tenant as string) ?? "demo-workshop");
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });
    const [document] = await db.select({ id: invoicesTable.id }).from(invoicesTable)
      .where(and(eq(invoicesTable.id, req.params.id), eq(invoicesTable.tenant_id, tenant.id))).limit(1);
    if (!document) return res.status(404).json({ error: "Invoice not found" });
    return res.json(await documentHistory({ tenantId: tenant.id, documentType: "invoice", documentId: document.id }));
  } catch { return res.status(500).json({ error: "Could not load sent history" }); }
});

/* ──────────────────────────────────────────────────────────────────────────
   POST /invoices/:id/void
─────────────────────────────────────────────────────────────────────────── */
router.post("/:id/void", async (req, res) => {
  if (!assertFinanceRole(req as AuthRequest, res)) return;
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const [inv] = await db.update(invoicesTable)
      .set({ status: "void", voided_at: new Date(), updated_at: new Date() })
      .where(and(eq(invoicesTable.id, req.params.id), eq(invoicesTable.tenant_id, tenant.id)))
      .returning();

    return res.json({ invoice: inv });
  } catch (err) {
    console.error("POST /invoices/:id/void", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ──────────────────────────────────────────────────────────────────────────
   POST /invoices/:id/lines
─────────────────────────────────────────────────────────────────────────── */
router.post("/:id/lines", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const [inv] = await db.select({ id: invoicesTable.id }).from(invoicesTable)
      .where(and(eq(invoicesTable.id, req.params.id), eq(invoicesTable.tenant_id, tenant.id))).limit(1);
    if (!inv) return res.status(404).json({ error: "Invoice not found" });

    const { description, type, part_number, qty, unit_price, discount, notes } = req.body as Record<string, string>;
    if (!description) return res.status(400).json({ error: "description is required" });

    const qtyNum   = parseFloat(qty  ?? "1");
    const priceNum = parseFloat(unit_price ?? "0");
    const discNum  = parseFloat(discount ?? "0");
    const total    = Math.max(0, qtyNum * priceNum - discNum).toFixed(2);

    const [maxRow] = await db
      .select({ m: sql<number>`coalesce(max(${invoiceLineItemsTable.sort_order}), -1)` })
      .from(invoiceLineItemsTable)
      .where(eq(invoiceLineItemsTable.invoice_id, req.params.id));
    const maxSort = maxRow?.m ?? -1;

    const [line] = await db.insert(invoiceLineItemsTable).values({
      invoice_id:  req.params.id,
      sort_order:  maxSort + 1,
      description,
      type:        type ?? "labour",
      part_number: part_number ?? null,
      qty:         qtyNum.toFixed(2),
      unit_price:  priceNum.toFixed(2),
      discount:    discNum.toFixed(2),
      line_total:  total,
      notes:       notes ?? null,
    }).returning();

    await recalcInvoice(req.params.id);

    return res.status(201).json({ line });
  } catch (err) {
    console.error("POST /invoices/:id/lines", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ──────────────────────────────────────────────────────────────────────────
   DELETE /invoices/:id/lines/:lineId
─────────────────────────────────────────────────────────────────────────── */
router.delete("/:id/lines/:lineId", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    // Verify the invoice belongs to the caller's tenant
    const [inv] = await db.select({ id: invoicesTable.id })
      .from(invoicesTable)
      .where(and(eq(invoicesTable.id, req.params.id), eq(invoicesTable.tenant_id, tenant.id)))
      .limit(1);
    if (!inv) return res.status(404).json({ error: "Invoice not found" });

    await db.delete(invoiceLineItemsTable)
      .where(and(
        eq(invoiceLineItemsTable.id, req.params.lineId),
        eq(invoiceLineItemsTable.invoice_id, req.params.id),
      ));

    await recalcInvoice(req.params.id);
    return res.json({ ok: true });
  } catch (err) {
    console.error("DELETE /invoices/:id/lines/:lineId", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ──────────────────────────────────────────────────────────────────────────
   POST /invoices/:id/payments   — record a payment
─────────────────────────────────────────────────────────────────────────── */
router.post("/:id/payments", async (req, res) => {
  if (!assertFinanceRole(req as AuthRequest, res)) return;
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const [inv] = await db.select()
      .from(invoicesTable)
      .where(and(eq(invoicesTable.id, req.params.id), eq(invoicesTable.tenant_id, tenant.id)))
      .limit(1);
    if (!inv) return res.status(404).json({ error: "Invoice not found" });

    if (await checkInvoiceNeedsSync(inv, tenant.id)) {
      return res.status(409).json({ code: "invoice_sync_required", error: INVOICE_SYNC_REQUIRED });
    }

    const { method, amount, reference, notes, paid_at } = req.body as Record<string, string>;
    if (!method || !amount) return res.status(400).json({ error: "method and amount are required" });

    const [customer] = inv.client_id
      ? await db.select({ name: clientsTable.name, email: clientsTable.email }).from(clientsTable)
        .where(and(eq(clientsTable.id, inv.client_id), eq(clientsTable.tenant_id, tenant.id))).limit(1)
      : [];
    const payment = await db.transaction(async (tx) => {
      const [recorded] = await tx.insert(paymentsTable).values({
        tenant_id:  tenant.id,
        invoice_id: req.params.id,
        method:     method as any,
        amount:     parseFloat(amount).toFixed(2),
        reference:  reference ?? null,
        notes:      notes ?? null,
        paid_at:    paid_at ? new Date(paid_at) : new Date(),
      }).returning();
      await queueSlackAlert("payment_success", `recorded-payment:${recorded.id}`, {
        title: "CEEDA production — Payment recorded", occurredAt: recorded.paid_at.toISOString(),
        path: `/${tenant.slug}/invoices/${inv.id}`,
        fields: {
          Type: "Manually recorded invoice payment", Workshop: tenant.name, Customer: customer?.name,
          Email: customer?.email, Invoice: inv.ref, Amount: `${recorded.amount} ${tenant.currency}`,
          Method: recorded.method, Reference: recorded.reference, "Payment ID": recorded.id,
        },
      }, tx);
      return recorded;
    });

    await recalcPaid(req.params.id);
    const [fresh] = await db.select().from(invoicesTable).where(eq(invoicesTable.id, req.params.id)).limit(1);

    await drainSlackAlerts();
    return res.status(201).json({ payment, invoice: fresh });
  } catch (err) {
    console.error("POST /invoices/:id/payments", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ──────────────────────────────────────────────────────────────────────────
   DELETE /invoices/:id/payments/:paymentId
─────────────────────────────────────────────────────────────────────────── */
router.delete("/:id/payments/:paymentId", async (req, res) => {
  if (!assertFinanceRole(req as AuthRequest, res)) return;
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    await db.delete(paymentsTable)
      .where(and(
        eq(paymentsTable.id, req.params.paymentId),
        eq(paymentsTable.invoice_id, req.params.id),
        eq(paymentsTable.tenant_id, tenant.id),
      ));

    await recalcPaid(req.params.id);
    const [fresh] = await db.select().from(invoicesTable).where(eq(invoicesTable.id, req.params.id)).limit(1);
    return res.json({ ok: true, invoice: fresh });
  } catch (err) {
    console.error("DELETE /invoices/:id/payments/:paymentId", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ──────────────────────────────────────────────────────────────────────────
   DELETE /invoices/:id   — hard delete if draft, else void
─────────────────────────────────────────────────────────────────────────── */
router.delete("/:id", async (req, res) => {
  if (!assertFinanceRole(req as AuthRequest, res)) return;
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const [inv] = await db.select({ id: invoicesTable.id, status: invoicesTable.status })
      .from(invoicesTable)
      .where(and(eq(invoicesTable.id, req.params.id), eq(invoicesTable.tenant_id, tenant.id)))
      .limit(1);
    if (!inv) return res.status(404).json({ error: "Invoice not found" });

    if (inv.status === "draft") {
      await db.delete(invoiceLineItemsTable).where(eq(invoiceLineItemsTable.invoice_id, req.params.id));
      await db.delete(paymentsTable).where(and(eq(paymentsTable.invoice_id, req.params.id), eq(paymentsTable.tenant_id, tenant.id)));
      await db.delete(invoicesTable).where(eq(invoicesTable.id, req.params.id));
    } else {
      await db.update(invoicesTable).set({ status: "void", voided_at: new Date(), updated_at: new Date() })
        .where(and(eq(invoicesTable.id, req.params.id), eq(invoicesTable.tenant_id, tenant.id)));
    }

    return res.json({ ok: true });
  } catch (err) {
    console.error("DELETE /invoices/:id", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
