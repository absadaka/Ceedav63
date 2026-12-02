import { Router } from "express";
import { selectedChannels, sendDocumentChannel, documentHistory } from "../lib/documentMessages";
import { sql, eq, and, or, desc, ilike, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  db, tenantsTable, clientsTable, vehiclesTable, usersTable,
  quotationsTable, quoteLineItemsTable, jobsTable, jobPartsTable,
  bookingsTable, catalogItemsTable, jobStatusHistoryTable,
  tenantSettingsTable, jobNotesTable,
} from "@workspace/db";
import { getCachedTenantBySlug } from "../lib/authCache.js";
import { retryOnSeqConflict, withTenantSeqLock } from "../lib/seqInsert.js";
import { reserveJobAllowance, respondJobLimit } from "../lib/jobAllowance";
import { quoteAdvancePaymentsTable } from "@workspace/db";
import { syncDraftInvoicesForQuotation } from "./invoices.js";
import { sendEmail, quotationEmailHtml, generateQuoteActionToken, verifyQuoteActionToken, quoteActionResultHtml, absoluteAssetUrl } from "../services/email.js";
import { sendWhatsApp, quotationSmsBody } from "../services/sms.js";
import { buildCustomerWhatsApp } from "../services/customerWhatsAppTemplates.js";
import { quotationApprovalPrompt } from "../services/quotationApprovalPrompt.js";
import { quotationPdfHtml } from "../services/pdfTemplates.js";
import { getUncachableStripeClient } from "../services/stripeClient.js";
import { createDocToken, verifyDocToken, createPaymentReceiptToken } from "../lib/docToken.js";
import type { AuthRequest } from "../middleware/requireTenant.js";
import { approvalChanges, approveCurrentQuotation, getQuotationChanges, QuotationRevisionError, withQuoteRevision } from "../services/quotationRevision.js";

const router = Router();

async function resolveTenant(slug: string) {
  return getCachedTenantBySlug(slug);
}

/**
 * Sensitive financial mutations (recording/deleting advance payments,
 * changing advance terms) are restricted to billing-capable roles.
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

/* ─── Totals recalc helper ────────────────────────────────────────────────── */
async function recalcTotals(quotationId: string, overrideDiscount?: number, overrideTaxRate?: number, queryDb: Pick<typeof db, "select" | "update"> = db) {
  const lines = await queryDb
    .select({ line_total: quoteLineItemsTable.line_total })
    .from(quoteLineItemsTable)
    .where(eq(quoteLineItemsTable.quotation_id, quotationId));

  const [qt] = await queryDb
    .select({ discount: quotationsTable.discount, tax_rate: quotationsTable.tax_rate })
    .from(quotationsTable)
    .where(eq(quotationsTable.id, quotationId))
    .limit(1);

  const subtotal   = lines.reduce((acc, l) => acc + parseFloat(l.line_total ?? "0"), 0);
  const discount   = overrideDiscount  ?? parseFloat(qt?.discount  ?? "0");
  const taxRate    = overrideTaxRate   ?? parseFloat(qt?.tax_rate  ?? "5");
  const taxable    = Math.max(0, subtotal - discount);
  const tax_amount = parseFloat((taxable * taxRate / 100).toFixed(2));
  const total      = parseFloat((taxable + tax_amount).toFixed(2));

  await queryDb
    .update(quotationsTable)
    .set({
      subtotal:   subtotal.toFixed(2),
      tax_amount: tax_amount.toFixed(2),
      total:      total.toFixed(2),
      updated_at: new Date(),
    })
    .where(eq(quotationsTable.id, quotationId));

  return { subtotal, discount, tax_rate: taxRate, tax_amount, total };
}

/* ─── GET /quotations/meta/advisors ───────────────────────────────────────── */
router.get("/meta/advisors", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const rows = await db
      .select({ id: usersTable.id, name: usersTable.name, email: usersTable.email, role: usersTable.role })
      .from(usersTable)
      .where(and(
        eq(usersTable.tenant_id, tenant.id),
        isNull(usersTable.deleted_at),
        or(
          eq(usersTable.role, "service_advisor"),
          eq(usersTable.role, "admin"),
          eq(usersTable.role, "owner"),
        ),
      ))
      .orderBy(usersTable.name);

    res.json(rows);
  } catch (e: any) {
    console.error("GET /quotations/meta/advisors", e);
    res.status(500).json({ error: e.message });
  }
});

/* ─── GET /quotations ─────────────────────────────────────────────────────── */
router.get("/", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const page   = Math.max(1, parseInt((req.query.page as string) ?? "1"));
    const limit  = Math.min(100, parseInt((req.query.limit as string) ?? "50"));
    const offset = (page - 1) * limit;
    const q      = ((req.query.q as string) ?? "").trim();
    const status = req.query.status as string | undefined;

    const advisorAlias = alias(usersTable, "adv");

    const VALID_STATUSES = ["draft", "sent", "viewed", "approved", "rejected", "expired"];

    const conditions: any[] = [
      eq(quotationsTable.tenant_id, tenant.id),
      ...(status && VALID_STATUSES.includes(status)
        ? [eq(quotationsTable.status, status as any)] : []),
      ...(q ? [or(
        ilike(quotationsTable.ref,  `%${q}%`),
        ilike(clientsTable.name,    `%${q}%`),
        ilike(clientsTable.phone,   `%${q}%`),
        ilike(vehiclesTable.plate,  `%${q}%`),
      )] : []),
    ];

    const base = and(...conditions);

    const [rows, countRow] = await Promise.all([
      db
        .select({
          id:              quotationsTable.id,
          ref:             quotationsTable.ref,
          status:          quotationsTable.status,
          estimated_hours: quotationsTable.estimated_hours,
          subtotal:        quotationsTable.subtotal,
          discount:        quotationsTable.discount,
          tax_rate:        quotationsTable.tax_rate,
          tax_amount:      quotationsTable.tax_amount,
          total:           quotationsTable.total,
          expires_at:      quotationsTable.expires_at,
          sent_at:         quotationsTable.sent_at,
          approved_at:     quotationsTable.approved_at,
          converted_job_id:quotationsTable.converted_job_id,
          created_at:      quotationsTable.created_at,
          client_id:       quotationsTable.client_id,
          client_name:     clientsTable.name,
          client_phone:    clientsTable.phone,
          vehicle_id:      quotationsTable.vehicle_id,
          plate_number:    vehiclesTable.plate,
          vehicle_make:    vehiclesTable.make,
          vehicle_model:   vehiclesTable.model,
          advisor_id:      quotationsTable.advisor_id,
          advisor_name:    advisorAlias.name,
        })
        .from(quotationsTable)
        .leftJoin(clientsTable, eq(clientsTable.id, quotationsTable.client_id))
        .leftJoin(vehiclesTable, eq(vehiclesTable.id, quotationsTable.vehicle_id))
        .leftJoin(advisorAlias, eq(advisorAlias.id, quotationsTable.advisor_id))
        .where(base)
        .orderBy(desc(quotationsTable.created_at))
        .limit(limit)
        .offset(offset),

      db
        .select({ count: sql<number>`cast(count(*) as int)` })
        .from(quotationsTable)
        .leftJoin(clientsTable, eq(clientsTable.id, quotationsTable.client_id))
        .leftJoin(vehiclesTable, eq(vehiclesTable.id, quotationsTable.vehicle_id))
        .where(base),
    ]);

    // Status summary
    const summary = await db
      .select({
        status: quotationsTable.status,
        count:  sql<number>`cast(count(*) as int)`,
        total:  sql<string>`cast(sum(${quotationsTable.total}) as text)`,
      })
      .from(quotationsTable)
      .where(eq(quotationsTable.tenant_id, tenant.id))
      .groupBy(quotationsTable.status);

    res.json({ rows, total: countRow[0]?.count ?? 0, page, limit, summary });
  } catch (e: any) {
    console.error("GET /quotations", e);
    res.status(500).json({ error: e.message });
  }
});

/* ─── GET /quotations/email-action — approve/reject from email link ──────── */
router.all("/email-action", async (req, res) => {
  if (req.method !== "GET" && req.method !== "POST") return res.status(405).send("Method not allowed");
  try {
    const token = req.query.token as string;
    const slug = (req.query.tenant as string) ?? "demo-workshop";
    if (!token) return res.status(400).send("Missing token");

    const parsed = verifyQuoteActionToken(token);
    if (!parsed) return res.status(400).send("Invalid or expired link");

    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).send("Tenant not found");

    const [existing] = await db.select({
        id: quotationsTable.id, ref: quotationsTable.ref, status: quotationsTable.status,
        client_id: quotationsTable.client_id,
        advance_type: quotationsTable.advance_type, advance_amount: quotationsTable.advance_amount,
        advance_paid: quotationsTable.advance_paid,
        sent_at: quotationsTable.sent_at,
      })
      .from(quotationsTable)
      .where(and(eq(quotationsTable.id, parsed.quotationId), eq(quotationsTable.tenant_id, tenant.id)))
      .limit(1);

    if (!existing) {
      return res.send(quoteActionResultHtml(tenant.name ?? "Workshop", parsed.action, "Unknown", false, "Quotation not found."));
    }
    const [archivedExpress] = await db.select({id:jobsTable.id}).from(jobsTable).where(and(
      eq(jobsTable.tenant_id,tenant.id),eq(jobsTable.quotation_id,existing.id),eq(jobsTable.type,"quick_repair"))).limit(1);
    if (archivedExpress) return res.status(409).send(quoteActionResultHtml(
      tenant.name ?? "Workshop", parsed.action, existing.ref, false,
      "This quotation belongs to read-only Express history. Please contact the workshop about new work."));

    if (existing.status === "approved" || existing.status === "rejected") {
      const shopName = tenant.name ?? "Workshop";
      const alreadyMsg = existing.status === "approved"
        ? `Quotation <strong>${existing.ref}</strong> has already been approved. If you need to make any changes, kindly contact <strong>${shopName}</strong>.`
        : `Quotation <strong>${existing.ref}</strong> has already been rejected. If you need to make any changes, kindly contact <strong>${shopName}</strong>.`;
      const alreadyAction = existing.status === "approved" ? "approve" : "reject";
      return res.send(quoteActionResultHtml(shopName, alreadyAction as "approve" | "reject", existing.ref, true, alreadyMsg));
    }

    const changes = await getQuotationChanges(existing.id, tenant.id);
    if (!["sent", "viewed"].includes(existing.status) ||
        (parsed.version ? parsed.version !== String(existing.sent_at?.getTime()) : changes.length > 0)) {
      return res.status(409).send(quoteActionResultHtml(tenant.name ?? "Workshop", parsed.action, existing.ref, false,
        "This quotation has changed. Please use the latest quotation sent by the workshop."));
    }
    // Link previews and security scanners must never approve/reject a quotation.
    if (req.method === "GET") return res.send(quotationApprovalPrompt({
      shopName: tenant.name ?? "Workshop", reference: existing.ref, action: parsed.action, changes,
    }));
    const now = new Date();

    if (parsed.action === "approve") {
      await approveCurrentQuotation(parsed.quotationId, tenant.id, parsed.version ?? null);

      const advanceAmount = parseFloat(existing.advance_amount ?? "0");
      if (existing.advance_type !== "none" && advanceAmount > 0 && existing.advance_paid !== "true") {
        try {
          const [client] = existing.client_id
            ? await db.select({ name: clientsTable.name, email: clientsTable.email })
                .from(clientsTable).where(eq(clientsTable.id, existing.client_id)).limit(1)
            : [null];

          const stripe = await getUncachableStripeClient();
          // APP_URL (https://www.ceeda.me in production) must take priority — the bare
          // ceeda.me domain is not served, and REPLIT_DOMAINS is unreliable for prod URLs.
          const stripeReturnBase = process.env.APP_URL
            ?? (process.env.REPLIT_DEV_DOMAIN
              ? `https://${process.env.REPLIT_DEV_DOMAIN}`
              : "https://www.ceeda.me");
          const session = await stripe.checkout.sessions.create({
            payment_method_types: ["card"],
            mode: "payment",
            line_items: [{
              price_data: {
                currency: (tenant.currency ?? "AED").toLowerCase(),
                unit_amount: Math.round(advanceAmount * 100),
                product_data: {
                  name: `Advance Payment — ${existing.ref}`,
                  description: `Advance payment for quotation ${existing.ref}`,
                },
              },
              quantity: 1,
            }],
            metadata: {
              quotation_id: existing.id,
              quotation_ref: existing.ref,
              type: "advance_payment",
            },
            ...(client?.email ? { customer_email: client.email } : {}),
            success_url: `${stripeReturnBase}/api/advance-success/${existing.id}?doc_token=${encodeURIComponent(createPaymentReceiptToken("quotation", existing.id, tenant.id))}`,
            cancel_url: `${stripeReturnBase}/api/advance-success/${existing.id}?doc_token=${encodeURIComponent(createPaymentReceiptToken("quotation", existing.id, tenant.id))}`,
          });

          await db.update(quotationsTable).set({
            advance_stripe_url: session.url,
            advance_stripe_session_id: session.id,
            updated_at: now,
          }).where(eq(quotationsTable.id, existing.id));

          return res.redirect(session.url!);
        } catch (stripeErr: any) {
          console.error("[email-action] Stripe advance checkout error:", stripeErr.message);
        }
      }
    } else {
      await db.update(quotationsTable)
        .set({ status: "rejected", rejected_at: now, updated_at: now })
        .where(eq(quotationsTable.id, parsed.quotationId));

      const [job] = await db.select({ id: jobsTable.id, status: jobsTable.status })
        .from(jobsTable)
        .where(and(eq(jobsTable.quotation_id, parsed.quotationId), eq(jobsTable.tenant_id, tenant.id)))
        .limit(1);

      if (job) {
        await db.update(jobsTable)
          .set({ status: "cancelled", cancellation_note: "Quotation rejected by customer via email", updated_at: now })
          .where(eq(jobsTable.id, job.id));

        await db.insert(jobStatusHistoryTable).values({
          job_id: job.id,
          tenant_id: tenant.id,
          from_status: job.status,
          to_status: "cancelled",
          note: "Quotation rejected by customer via email",
          created_at: now,
        });
      }
    }

    res.send(quoteActionResultHtml(tenant.name ?? "Workshop", parsed.action, existing.ref, true));
  } catch (e: any) {
    console.error("GET /quotations/email-action", e);
    res.status(500).send("Something went wrong. Please contact the workshop.");
  }
});

/* ─── GET /quotations/:id ─────────────────────────────────────────────────── */
router.get("/:id", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const advisorAlias  = alias(usersTable, "adv");
    const creatorAlias  = alias(usersTable, "creator");

    const [quotation] = await db
      .select({
        id:               quotationsTable.id,
        ref:              quotationsTable.ref,
        seq:              quotationsTable.seq,
        status:           quotationsTable.status,
        estimated_hours:  quotationsTable.estimated_hours,
        subtotal:         quotationsTable.subtotal,
        discount:         quotationsTable.discount,
        tax_rate:         quotationsTable.tax_rate,
        tax_amount:       quotationsTable.tax_amount,
        total:            quotationsTable.total,
        notes:            quotationsTable.notes,
        internal_note:    quotationsTable.internal_note,
        expires_at:       quotationsTable.expires_at,
        sent_at:          quotationsTable.sent_at,
        approved_at:      quotationsTable.approved_at,
        rejected_at:      quotationsTable.rejected_at,
        converted_job_id: quotationsTable.converted_job_id,
        booking_id:       quotationsTable.booking_id,
        created_at:       quotationsTable.created_at,
        updated_at:       quotationsTable.updated_at,
        client_id:        quotationsTable.client_id,
        client_name:      clientsTable.name,
        client_phone:     clientsTable.phone,
        client_email:     clientsTable.email,
        vehicle_id:       quotationsTable.vehicle_id,
        plate_number:     vehiclesTable.plate,
        vehicle_make:     vehiclesTable.make,
        vehicle_model:    vehiclesTable.model,
        vehicle_year:     vehiclesTable.year,
        vehicle_color:    vehiclesTable.color,
        vehicle_vin:      vehiclesTable.vin,
        vehicle_mileage:  vehiclesTable.mileage,
        advisor_id:       quotationsTable.advisor_id,
        advisor_name:     advisorAlias.name,
        advisor_email:    advisorAlias.email,
        created_by_name:  creatorAlias.name,
        advance_type:              quotationsTable.advance_type,
        advance_value:             quotationsTable.advance_value,
        advance_amount:            quotationsTable.advance_amount,
        advance_paid:              quotationsTable.advance_paid,
        advance_paid_at:           quotationsTable.advance_paid_at,
        advance_stripe_url:        quotationsTable.advance_stripe_url,
        advance_stripe_session_id: quotationsTable.advance_stripe_session_id,
      })
      .from(quotationsTable)
      .leftJoin(clientsTable, eq(clientsTable.id, quotationsTable.client_id))
      .leftJoin(vehiclesTable, eq(vehiclesTable.id, quotationsTable.vehicle_id))
      .leftJoin(advisorAlias, eq(advisorAlias.id, quotationsTable.advisor_id))
      .leftJoin(creatorAlias, eq(creatorAlias.id, quotationsTable.created_by))
      .where(and(eq(quotationsTable.id, req.params.id), eq(quotationsTable.tenant_id, tenant.id)))
      .limit(1);

    if (!quotation) return res.status(404).json({ error: "Quotation not found" });

    const [lineItems, advancePayments] = await Promise.all([
      db
        .select()
        .from(quoteLineItemsTable)
        .where(eq(quoteLineItemsTable.quotation_id, quotation.id))
        .orderBy(quoteLineItemsTable.sort_order),
      db
        .select()
        .from(quoteAdvancePaymentsTable)
        .where(eq(quoteAdvancePaymentsTable.quotation_id, quotation.id))
        .orderBy(quoteAdvancePaymentsTable.paid_at),
    ]);

    // Calculate remaining balance
    const totalPaid = advancePayments.reduce((s, p) => s + parseFloat(p.amount ?? "0"), 0);
    const balance   = parseFloat(quotation.total ?? "0") - totalPaid;

    const revisionNotes = await db.select({ note: jobNotesTable.note, type: jobNotesTable.type })
      .from(jobNotesTable).innerJoin(jobsTable, eq(jobNotesTable.job_id, jobsTable.id))
      .where(and(eq(jobsTable.quotation_id, quotation.id), eq(jobNotesTable.tenant_id, tenant.id), eq(jobNotesTable.type, "quotation_revision")))
      .orderBy(jobNotesTable.created_at);
    res.json({ quotation, lineItems, advancePayments, totalPaid, balance, approvalChanges: approvalChanges(revisionNotes, quotation.id) });
  } catch (e: any) {
    console.error("GET /quotations/:id", e);
    res.status(500).json({ error: e.message });
  }
});

/* ─── GET /quotations/:id/pdf-token — issue a signed token (requires auth) ── */
router.get("/:id/pdf-token", async (req: AuthRequest, res) => {
  try {
    const tenant = req.tenant;
    if (!tenant) return res.status(401).json({ error: "Not authenticated." });

    const [q] = await db
      .select({ id: quotationsTable.id })
      .from(quotationsTable)
      .where(and(eq(quotationsTable.id, req.params.id), eq(quotationsTable.tenant_id, tenant.id)))
      .limit(1);
    if (!q) return res.status(404).json({ error: "Quotation not found." });

    return res.json({ token: createDocToken("quotation", q.id, tenant.id) });
  } catch (err) {
    console.error("GET /quotations/:id/pdf-token", err);
    return res.status(500).json({ error: "Internal server error." });
  }
});

/* ─── GET /quotations/:id/pdf ─────────────────────────────────────────────── */
router.get("/:id/pdf", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).send("Tenant not found");

    const rawToken = req.query.doc_token as string | undefined;
    if (!verifyDocToken(rawToken, "quotation", req.params.id, tenant.id)) {
      return res.status(403).send("Access denied. This link has expired or is invalid.");
    }

    const [q] = await db
      .select()
      .from(quotationsTable)
      .where(and(eq(quotationsTable.id, req.params.id), eq(quotationsTable.tenant_id, tenant.id)))
      .limit(1);
    if (!q) return res.status(404).send("Quotation not found");

    const [client] = q.client_id
      ? await db.select({ name: clientsTable.name, phone: clientsTable.phone, email: clientsTable.email })
          .from(clientsTable).where(and(eq(clientsTable.id, q.client_id), eq(clientsTable.tenant_id, tenant.id))).limit(1)
      : [null];

    const [vehicle] = q.vehicle_id
      ? await db.select({ plate: vehiclesTable.plate, make: vehiclesTable.make, model: vehiclesTable.model, year: vehiclesTable.year, vin: vehiclesTable.vin })
          .from(vehiclesTable).where(and(eq(vehiclesTable.id, q.vehicle_id), eq(vehiclesTable.tenant_id, tenant.id))).limit(1)
      : [null];

    const lines = await db.select().from(quoteLineItemsTable)
      .where(eq(quoteLineItemsTable.quotation_id, q.id))
      .orderBy(quoteLineItemsTable.sort_order);

    const html = quotationPdfHtml(
      { name: tenant.name ?? "Workshop", logoUrl: absoluteAssetUrl(tenant.logo_url), phone: tenant.phone, email: tenant.email, address: tenant.address, vatNumber: tenant.vat_number, currency: tenant.currency ?? "AED" },
      {
        ref: q.ref, status: q.status ?? "draft", date: q.created_at,
        clientName: client?.name, clientPhone: client?.phone, clientEmail: client?.email,
        vehiclePlate: vehicle?.plate, vehicleMake: vehicle?.make, vehicleModel: vehicle?.model,
        vehicleYear: vehicle?.year, vehicleVin: vehicle?.vin,
        lines: lines.map(l => ({ description: l.description, type: l.type ?? "", qty: String(l.qty), unitPrice: String(l.unit_price), lineTotal: String(l.line_total) })),
        subtotal: q.subtotal ?? undefined, discount: q.discount ?? undefined,
        taxRate: q.tax_rate ?? undefined, taxAmount: q.tax_amount ?? undefined,
        total: q.total ?? undefined, notes: q.notes,
      },
    );
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    return res.send(html);
  } catch (err) {
    console.error("GET /quotations/:id/pdf", err);
    return res.status(500).send("Something went wrong");
  }
});

/* ─── POST /quotations ────────────────────────────────────────────────────── */
router.post("/", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const {
      client_id, vehicle_id, advisor_id, booking_id,
      estimated_hours, notes, internal_note, tax_rate,
      expires_at,
    } = req.body;

    const effectiveTaxRate = tax_rate !== undefined && tax_rate !== null && tax_rate !== ""
      ? String(tax_rate)
      : await tenantDefaultTaxRate(tenant.id);

    const quotation = await retryOnSeqConflict(() => withTenantSeqLock(tenant.id, async (tx) => {
      const [{ seq }] = await tx
        .select({ seq: sql<number>`cast(coalesce(max(seq), 0) + 1 as int)` })
        .from(quotationsTable)
        .where(eq(quotationsTable.tenant_id, tenant.id));

      const year = new Date().getFullYear();
      const ref  = `QT-${year}-${String(seq).padStart(4, "0")}`;

      const [row] = await tx
        .insert(quotationsTable)
        .values({
          tenant_id:       tenant.id,
          seq,
          ref,
          client_id:       client_id      || null,
          vehicle_id:      vehicle_id     || null,
          advisor_id:      advisor_id     || null,
          booking_id:      booking_id     || null,
          estimated_hours: estimated_hours ? String(estimated_hours) : null,
          notes:           notes          || null,
          internal_note:   internal_note  || null,
          tax_rate:        effectiveTaxRate,
          expires_at:      expires_at ? new Date(expires_at) : null,
          status: "draft",
        })
        .returning();
      return row;
    }));

    res.status(201).json({ quotation });
  } catch (e: any) {
    console.error("POST /quotations", e);
    res.status(500).json({ error: e.message });
  }
});

/* ──────────────────────────────────────────────────────────────────────────
   POST /quotations/from-job/:jobId  —  create quotation pre-filled from job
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

    if (job.type === "express_job") return res.status(409).json({error:"Express Jobs go directly from Inspection to Work Done and do not use quotations."});
    if (job.quotation_id) {
      const [existing] = await db.select().from(quotationsTable)
        .where(and(eq(quotationsTable.id, job.quotation_id), eq(quotationsTable.tenant_id, tenant.id)))
        .limit(1);
      if (existing) {
        return res.status(200).json({ quotation: existing, reused: true });
      }
    }

    const quotation = await retryOnSeqConflict(() => withTenantSeqLock(tenant.id, async (tx) => {
      const [{ seq }] = await tx
        .select({ seq: sql<number>`cast(coalesce(max(seq), 0) + 1 as int)` })
        .from(quotationsTable)
        .where(eq(quotationsTable.tenant_id, tenant.id));

      const year = new Date().getFullYear();
      const ref  = `QT-${year}-${String(seq).padStart(4, "0")}`;

      const [row] = await tx
        .insert(quotationsTable)
        .values({
          tenant_id:  tenant.id,
          seq,
          ref,
          client_id:  job.client_id  ?? undefined,
          vehicle_id: job.vehicle_id ?? undefined,
          advisor_id: job.advisor_id ?? undefined,
          tax_rate:   await tenantDefaultTaxRate(tenant.id),
          status:     "draft",
          notes:      null,
        })
        .returning();
      return row;
    }));

    const jobParts = await db
      .select()
      .from(jobPartsTable)
      .where(and(eq(jobPartsTable.job_id, job.id), eq(jobPartsTable.tenant_id, tenant.id)));

    // Fetch catalog for price lookup (services get their catalog price; parts stay 0)
    const catalogItems = await db
      .select()
      .from(catalogItemsTable)
      .where(and(eq(catalogItemsTable.tenant_id, tenant.id), eq(catalogItemsTable.is_active, true)));

    const catalogByName = new Map(catalogItems.map(c => [c.name.toLowerCase().trim(), c]));
    const catalogBySku  = new Map(
      catalogItems.filter(c => c.sku).map(c => [c.sku!.toLowerCase().trim(), c])
    );

    let lineOrder = 0;
    for (const p of jobParts) {
      // Try to match by SKU first, then by name
      const sku     = (p.part_number ?? "").toLowerCase().trim();
      const name    = (p.description  ?? "").toLowerCase().trim();
      const matched = (sku && catalogBySku.get(sku)) || catalogByName.get(name);

      const unitPrice = matched ? matched.unit_price : "0.00";
      const qty       = Number(p.qty ?? 1);
      const lineTotal = matched
        ? (qty * Number(matched.unit_price)).toFixed(2)
        : "0.00";

      await db.insert(quoteLineItemsTable).values({
        quotation_id: quotation.id,
        sort_order:   lineOrder++,
        description:  p.description,
        part_number:  p.part_number ?? null,
        qty:          p.qty,
        unit_price:   unitPrice,
        line_total:   lineTotal,
      });
    }

    await recalcTotals(quotation.id);

    // Link quotation back to the job
    await db.update(jobsTable)
      .set({ quotation_id: quotation.id, updated_at: new Date() })
      .where(eq(jobsTable.id, job.id));

    const [fresh] = await db.select().from(quotationsTable).where(eq(quotationsTable.id, quotation.id)).limit(1);

    return res.status(201).json({ quotation: fresh });
  } catch (err) {
    console.error("POST /quotations/from-job/:jobId", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ─── POST /quotations/sync-from-job/:jobId  —  re-sync existing quotation from job parts ─ */
router.post("/sync-from-job/:jobId", async (req, res) => {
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
    if (!job.quotation_id) return res.status(400).json({ error: "No quotation linked to this job" });

    const [quotation] = await db
      .select()
      .from(quotationsTable)
      .where(and(eq(quotationsTable.id, job.quotation_id), eq(quotationsTable.tenant_id, tenant.id)))
      .limit(1);
    if (!quotation) return res.status(404).json({ error: "Quotation not found" });

    await withQuoteRevision(quotation.id, tenant.id, (req as AuthRequest).user?.id, async (db) => {
    // Explicit sync replaces the quotation with current job items.
    await db.delete(quoteLineItemsTable)
      .where(eq(quoteLineItemsTable.quotation_id, quotation.id));

    // Fetch current job parts
    const jobParts = await db
      .select()
      .from(jobPartsTable)
      .where(and(eq(jobPartsTable.job_id, job.id), eq(jobPartsTable.tenant_id, tenant.id)));

    // Catalog lookup for pricing
    const catalogItems = await db
      .select()
      .from(catalogItemsTable)
      .where(and(eq(catalogItemsTable.tenant_id, tenant.id), eq(catalogItemsTable.is_active, true)));

    const catalogByName = new Map(catalogItems.map(c => [c.name.toLowerCase().trim(), c]));
    const catalogBySku  = new Map(
      catalogItems.filter(c => c.sku).map(c => [c.sku!.toLowerCase().trim(), c])
    );

    let lineOrder = 0;
    for (const p of jobParts) {
      const sku     = (p.part_number ?? "").toLowerCase().trim();
      const name    = (p.description  ?? "").toLowerCase().trim();
      const matched = (sku && catalogBySku.get(sku)) || catalogByName.get(name);

      const unitPrice = matched ? matched.unit_price : "0.00";
      const qty       = Number(p.qty ?? 1);
      const lineTotal = matched
        ? (qty * Number(matched.unit_price)).toFixed(2)
        : "0.00";

      await db.insert(quoteLineItemsTable).values({
        quotation_id: quotation.id,
        sort_order:   lineOrder++,
        description:  p.description,
        part_number:  p.part_number ?? null,
        qty:          p.qty,
        unit_price:   unitPrice,
        line_total:   lineTotal,
      });
    }

    await recalcTotals(quotation.id, undefined, undefined, db);
    });
    const [fresh] = await db.select().from(quotationsTable).where(eq(quotationsTable.id, quotation.id)).limit(1);

    return res.status(200).json({ quotation: fresh });
  } catch (err) {
    console.error("POST /quotations/sync-from-job/:jobId", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ─── PUT /quotations/:id ─────────────────────────────────────────────────── */
router.put("/:id", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const {
      client_id, vehicle_id, advisor_id, booking_id,
      estimated_hours, notes, internal_note, tax_rate, discount, expires_at,
    } = req.body;

    const updates: Record<string, any> = { updated_at: new Date() };
    if (client_id        !== undefined) updates.client_id        = client_id || null;
    if (vehicle_id       !== undefined) updates.vehicle_id       = vehicle_id || null;
    if (advisor_id       !== undefined) updates.advisor_id       = advisor_id || null;
    if (booking_id       !== undefined) updates.booking_id       = booking_id || null;
    if (estimated_hours  !== undefined) updates.estimated_hours  = estimated_hours ? String(estimated_hours) : null;
    if (notes            !== undefined) updates.notes            = notes || null;
    if (internal_note    !== undefined) updates.internal_note    = internal_note || null;
    if (expires_at       !== undefined) updates.expires_at       = expires_at ? new Date(expires_at) : null;
    if (discount         !== undefined) updates.discount         = String(discount);
    if (tax_rate         !== undefined) updates.tax_rate         = String(tax_rate);

    await withQuoteRevision(req.params.id, tenant.id, (req as AuthRequest).user?.id, async (db) => {
    await db
      .update(quotationsTable)
      .set(updates)
      .where(and(eq(quotationsTable.id, req.params.id), eq(quotationsTable.tenant_id, tenant.id)));

    // Recalc totals if discount or tax_rate changed
    if (discount !== undefined || tax_rate !== undefined) {
      await recalcTotals(
        req.params.id,
        discount  !== undefined ? Number(discount)  : undefined,
        tax_rate  !== undefined ? Number(tax_rate)  : undefined,
        db,
      );
    }
    });

    const [quotation] = await db
      .select().from(quotationsTable)
      .where(eq(quotationsTable.id, req.params.id))
      .limit(1);

    res.json({ quotation });
  } catch (e: any) {
    console.error("PUT /quotations/:id", e);
    res.status(500).json({ error: e.message });
  }
});

/* ─── POST /quotations/:id/lines ──────────────────────────────────────────── */
router.post("/:id/lines", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const [qt] = await db.select({ id: quotationsTable.id }).from(quotationsTable)
      .where(and(eq(quotationsTable.id, req.params.id), eq(quotationsTable.tenant_id, tenant.id))).limit(1);
    if (!qt) return res.status(404).json({ error: "Quotation not found" });

    const { description, type = "labour", qty = "1.00", unit_price = "0.00", discount = "0.00", part_number, notes, sort_order } = req.body;
    if (!description) return res.status(400).json({ error: "description is required" });

    const q     = parseFloat(qty);
    const up    = parseFloat(unit_price);
    const disc  = parseFloat(discount);
    const lt    = parseFloat(((q * up) - disc).toFixed(2));

    const result = await withQuoteRevision(req.params.id, tenant.id, (req as AuthRequest).user?.id, async (db) => {
    // Max sort order
    const [{ maxOrder }] = await db
      .select({ maxOrder: sql<number>`cast(coalesce(max(sort_order), 0) as int)` })
      .from(quoteLineItemsTable)
      .where(eq(quoteLineItemsTable.quotation_id, req.params.id));

    let newSortOrder = sort_order ?? (maxOrder + 1);

    // Keep the discount line last: a new service/part line is inserted before
    // any existing discount line, which gets pushed to the end.
    const isDiscountLine = type === "discount" || lt < 0;
    if (!isDiscountLine && sort_order === undefined) {
      const discountLines = await db
        .select({ id: quoteLineItemsTable.id, sort_order: quoteLineItemsTable.sort_order })
        .from(quoteLineItemsTable)
        .where(and(
          eq(quoteLineItemsTable.quotation_id, req.params.id),
          or(eq(quoteLineItemsTable.type, "discount"), sql`${quoteLineItemsTable.line_total} < 0`),
        ))
        .orderBy(quoteLineItemsTable.sort_order);

      if (discountLines.length > 0) {
        newSortOrder = discountLines[0].sort_order ?? maxOrder;
        // push discount line(s) after the new line
        let next = maxOrder + 2;
        for (const dl of discountLines) {
          await db.update(quoteLineItemsTable)
            .set({ sort_order: next++ })
            .where(eq(quoteLineItemsTable.id, dl.id));
        }
      }
    }

    const [line] = await db
      .insert(quoteLineItemsTable)
      .values({
        quotation_id: req.params.id,
        description,
        type,
        qty:        qty.toString(),
        unit_price: unit_price.toString(),
        discount:   discount.toString(),
        line_total: lt.toString(),
        part_number: part_number || null,
        notes:       notes || null,
        sort_order:  newSortOrder,
      })
      .returning();

    const totals = await recalcTotals(req.params.id, undefined, undefined, db);
    return { line, totals };
    });
    await syncDraftInvoicesForQuotation(req.params.id).catch(e => console.error("auto-sync invoice", e));
    res.status(201).json(result);
  } catch (e: any) {
    console.error("POST /quotations/:id/lines", e);
    res.status(500).json({ error: e.message });
  }
});

/* ─── PUT /quotations/:id/lines/:lid ─────────────────────────────────────── */
router.put("/:id/lines/:lid", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    // Verify the quotation belongs to the caller's tenant
    const [qt] = await db.select({ id: quotationsTable.id })
      .from(quotationsTable)
      .where(and(eq(quotationsTable.id, req.params.id), eq(quotationsTable.tenant_id, tenant.id)))
      .limit(1);
    if (!qt) return res.status(404).json({ error: "Quotation not found" });

    const { description, type, qty, unit_price, discount, part_number, notes } = req.body;
    const updates: Record<string, any> = {};
    if (description  !== undefined) updates.description  = description;
    if (type         !== undefined) updates.type         = type;
    if (part_number  !== undefined) updates.part_number  = part_number || null;
    if (notes        !== undefined) updates.notes        = notes || null;

    // Fetch existing to recalc line_total — must belong to this quotation
    const [existing] = await db
      .select().from(quoteLineItemsTable)
      .where(and(
        eq(quoteLineItemsTable.id, req.params.lid),
        eq(quoteLineItemsTable.quotation_id, req.params.id),
      ))
      .limit(1);
    if (!existing) return res.status(404).json({ error: "Line not found" });

    const q  = qty        !== undefined ? parseFloat(qty)        : parseFloat(existing.qty);
    const up = unit_price !== undefined ? parseFloat(unit_price) : parseFloat(existing.unit_price);
    const d  = discount   !== undefined ? parseFloat(discount)   : parseFloat(existing.discount);
    updates.qty        = q.toString();
    updates.unit_price = up.toString();
    updates.discount   = d.toString();
    updates.line_total = ((q * up) - d).toFixed(2);

    const result = await withQuoteRevision(req.params.id, tenant.id, (req as AuthRequest).user?.id, async (db) => {
    const [line] = await db
      .update(quoteLineItemsTable)
      .set(updates)
      .where(and(
        eq(quoteLineItemsTable.id, req.params.lid),
        eq(quoteLineItemsTable.quotation_id, req.params.id),
      ))
      .returning();

    if (!line) throw new QuotationRevisionError("Line item not found", 404);
    const totals = await recalcTotals(req.params.id, undefined, undefined, db);
    return { line, totals };
    });
    await syncDraftInvoicesForQuotation(req.params.id).catch(e => console.error("auto-sync invoice", e));
    res.json(result);
  } catch (e: any) {
    console.error("PUT /quotations/:id/lines/:lid", e);
    res.status(500).json({ error: e.message });
  }
});

/* ─── DELETE /quotations/:id/lines/:lid ──────────────────────────────────── */
router.delete("/:id/lines/:lid", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    // Verify the quotation belongs to the caller's tenant
    const [qt] = await db.select({ id: quotationsTable.id })
      .from(quotationsTable)
      .where(and(eq(quotationsTable.id, req.params.id), eq(quotationsTable.tenant_id, tenant.id)))
      .limit(1);
    if (!qt) return res.status(404).json({ error: "Quotation not found" });

    const totals = await withQuoteRevision(req.params.id, tenant.id, (req as AuthRequest).user?.id, async (db) => {
    await db.delete(quoteLineItemsTable).where(and(
      eq(quoteLineItemsTable.id, req.params.lid),
      eq(quoteLineItemsTable.quotation_id, req.params.id),
    ));
    return recalcTotals(req.params.id, undefined, undefined, db);
    });
    await syncDraftInvoicesForQuotation(req.params.id).catch(e => console.error("auto-sync invoice", e));
    res.json({ ok: true, totals });
  } catch (e: any) {
    console.error("DELETE /quotations/:id/lines/:lid", e);
    res.status(500).json({ error: e.message });
  }
});

/* ─── POST /quotations/:id/advance ───────────────────────────────────────── */
router.post("/:id/advance", async (req, res) => {
  if (!assertFinanceRole(req as AuthRequest, res)) return;
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    // Verify the quotation belongs to the caller's tenant
    const [qt] = await db.select({ id: quotationsTable.id })
      .from(quotationsTable)
      .where(and(eq(quotationsTable.id, req.params.id), eq(quotationsTable.tenant_id, tenant.id)))
      .limit(1);
    if (!qt) return res.status(404).json({ error: "Quotation not found" });

    const { amount, method = "cash", reference, note, paid_at } = req.body;
    if (!amount || parseFloat(amount) <= 0) return res.status(400).json({ error: "amount must be > 0" });

    const [payment] = await db
      .insert(quoteAdvancePaymentsTable)
      .values({
        quotation_id: req.params.id,
        tenant_id:    tenant.id,
        amount:       String(parseFloat(amount).toFixed(2)),
        method,
        reference:    reference || null,
        note:         note || null,
        paid_at:      paid_at ? new Date(paid_at) : new Date(),
      })
      .returning();

    res.status(201).json({ payment });
  } catch (e: any) {
    console.error("POST /quotations/:id/advance", e);
    res.status(500).json({ error: e.message });
  }
});

/* ─── POST /quotations/:id/set-advance ──────────────────────────────────── */
router.post("/:id/set-advance", async (req, res) => {
  if (!assertFinanceRole(req as AuthRequest, res)) return;
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const { advance_type, advance_value } = req.body;
    if (!advance_type || !["none", "value", "percentage"].includes(advance_type)) {
      return res.status(400).json({ error: "advance_type must be none, value, or percentage" });
    }

    const [qt] = await db.select({ id: quotationsTable.id, total: quotationsTable.total })
      .from(quotationsTable)
      .where(and(eq(quotationsTable.id, req.params.id), eq(quotationsTable.tenant_id, tenant.id)))
      .limit(1);
    if (!qt) return res.status(404).json({ error: "Quotation not found" });

    let advanceAmount: string | null = null;

    if (advance_type === "none") {
      await db.update(quotationsTable).set({
        advance_type: "none",
        advance_value: null,
        advance_amount: null,
        advance_stripe_url: null,
        advance_stripe_session_id: null,
        advance_paid: "false",
        advance_paid_at: null,
        updated_at: new Date(),
      }).where(eq(quotationsTable.id, req.params.id));
    } else {
      const val = parseFloat(advance_value);
      if (!val || val <= 0) return res.status(400).json({ error: "advance_value must be > 0" });

      const total = parseFloat(qt.total ?? "0");
      if (advance_type === "percentage") {
        if (val > 100) return res.status(400).json({ error: "Percentage cannot exceed 100" });
        advanceAmount = (total * val / 100).toFixed(2);
      } else {
        if (val > total) return res.status(400).json({ error: "Advance value cannot exceed quotation total" });
        advanceAmount = val.toFixed(2);
      }

      await db.update(quotationsTable).set({
        advance_type,
        advance_value: val.toFixed(2),
        advance_amount: advanceAmount,
        updated_at: new Date(),
      }).where(eq(quotationsTable.id, req.params.id));
    }

    const [updated] = await db.select().from(quotationsTable).where(eq(quotationsTable.id, req.params.id)).limit(1);
    res.json({ quotation: updated });
  } catch (e: any) {
    console.error("POST /quotations/:id/set-advance", e);
    res.status(500).json({ error: e.message });
  }
});

/* ─── DELETE /quotations/:id/advance/:aid ────────────────────────────────── */
router.delete("/:id/advance/:aid", async (req, res) => {
  if (!assertFinanceRole(req as AuthRequest, res)) return;
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    // Verify the quotation belongs to the caller's tenant
    const [qt] = await db.select({ id: quotationsTable.id })
      .from(quotationsTable)
      .where(and(eq(quotationsTable.id, req.params.id), eq(quotationsTable.tenant_id, tenant.id)))
      .limit(1);
    if (!qt) return res.status(404).json({ error: "Quotation not found" });

    await db.delete(quoteAdvancePaymentsTable).where(and(
      eq(quoteAdvancePaymentsTable.id, req.params.aid),
      eq(quoteAdvancePaymentsTable.quotation_id, req.params.id),
      eq(quoteAdvancePaymentsTable.tenant_id, tenant.id),
    ));
    return res.json({ ok: true });
  } catch (e: any) {
    console.error("DELETE /quotations/:id/advance/:aid", e);
    return res.status(500).json({ error: e.message });
  }
});

/* ─── GET /quotations/:id/pdf (duplicate — dead code, secured for safety) ─── */
router.get("/:id/pdf", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const rawToken = req.query.doc_token as string | undefined;
    if (!verifyDocToken(rawToken, "quotation", req.params.id, tenant.id)) {
      return res.status(403).send("Access denied. This link has expired or is invalid.");
    }

    const [quotation] = await db.select().from(quotationsTable)
      .where(and(eq(quotationsTable.id, req.params.id), eq(quotationsTable.tenant_id, tenant.id)))
      .limit(1);
    if (!quotation) return res.status(404).json({ error: "Quotation not found" });

    const lines = await db.select().from(quoteLineItemsTable)
      .where(eq(quoteLineItemsTable.quotation_id, quotation.id));

    const advisor = quotation.advisor_id ? (await db.select().from(usersTable).where(eq(usersTable.id, quotation.advisor_id)).limit(1))[0] : null;

    let clientName = "—";
    let vehicleInfo = "";
    if (quotation.client_id) {
      const [cl] = await db.select().from(clientsTable).where(eq(clientsTable.id, quotation.client_id)).limit(1);
      if (cl) clientName = cl.name;
    }
    if (quotation.vehicle_id) {
      const [vh] = await db.select().from(vehiclesTable).where(eq(vehiclesTable.id, quotation.vehicle_id)).limit(1);
      if (vh) vehicleInfo = `${vh.make ?? ""} ${vh.model ?? ""} ${vh.year ?? ""}`.trim() + (vh.plate ? ` — ${vh.plate}` : "");
    }

    const fmtAed = (v: any) => {
      const n = parseFloat(v ?? "0");
      return `AED ${n.toFixed(2)}`;
    };

    const lineRows = lines.map((l, i) => {
      const isDiscount = (l.type === "discount") || parseFloat(l.line_total ?? "0") < 0;
      const c = isDiscount ? "color:#ea580c;" : "";
      return `
      <tr>
        <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:center;${c || "color:#666;"}">${i + 1}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #eee;${c}">${l.description ?? ""}${l.part_number ? `<br/><span style="font-size:11px;color:#888;">Part # ${l.part_number}</span>` : ""}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:center;${c}">${parseFloat(l.qty ?? "1").toFixed(0)}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:right;${c}">${fmtAed(l.unit_price)}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:right;font-weight:500;${c}">${fmtAed(l.line_total)}</td>
      </tr>`;
    }).join("");

    const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"/><title>Quotation ${quotation.ref}</title>
<style>
  @media print { body { margin: 0; } @page { margin: 20mm; } }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #222; max-width: 800px; margin: 0 auto; padding: 40px 30px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 30px; padding-bottom: 20px; border-bottom: 2px solid #161aff; }
  .ref { font-size: 28px; font-weight: 700; color: #161aff; }
  .meta { font-size: 13px; color: #666; margin-top: 4px; }
  .info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-bottom: 24px; }
  .info-box { background: #f8f9fa; border-radius: 8px; padding: 14px 16px; }
  .info-box h4 { margin: 0 0 6px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #888; }
  .info-box p { margin: 0; font-size: 14px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 24px; }
  thead th { background: #f1f3f5; padding: 10px 12px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #666; font-weight: 600; }
  .totals { width: 300px; margin-left: auto; }
  .totals .row { display: flex; justify-content: space-between; padding: 6px 0; font-size: 14px; }
  .totals .total-row { font-size: 18px; font-weight: 700; border-top: 2px solid #161aff; padding-top: 10px; margin-top: 6px; }
  .footer { margin-top: 40px; padding-top: 16px; border-top: 1px solid #eee; font-size: 12px; color: #999; text-align: center; }
  .print-btn { position: fixed; top: 20px; right: 20px; background: #161aff; color: #fff; border: none; padding: 10px 24px; border-radius: 8px; font-size: 14px; cursor: pointer; }
  .print-btn:hover { background: #1014cc; }
  @media print { .print-btn { display: none; } }
</style></head><body>
<button class="print-btn" onclick="window.print()">Print / Save PDF</button>
<div class="header">
  <div>
    ${tenant.logo_url ? `<img src="${absoluteAssetUrl(tenant.logo_url)}" alt="${tenant.name ?? ""}" style="max-height:52px;max-width:180px;object-fit:contain;display:block;margin-bottom:10px;" />` : ""}
    <div class="ref">${quotation.ref}</div>
    <div class="meta">Date: ${new Date(quotation.created_at ?? Date.now()).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}</div>
    <div class="meta">Status: <strong style="text-transform:capitalize;">${quotation.status}</strong></div>
  </div>
  <div style="text-align:right;">
    <div style="font-size:20px;font-weight:700;">QUOTATION</div>
    ${tenant.vat_number ? `<div class="meta">TRN: ${tenant.vat_number}</div>` : ""}
    ${advisor ? `<div class="meta">Advisor: ${advisor.name}</div>` : ""}
  </div>
</div>
<div class="info-grid">
  <div class="info-box"><h4>Customer</h4><p>${clientName}</p></div>
  <div class="info-box"><h4>Vehicle</h4><p>${vehicleInfo || "—"}</p></div>
</div>
<table>
  <thead><tr>
    <th style="text-align:center;width:40px;">#</th>
    <th style="text-align:left;">Description</th>
    <th style="text-align:center;width:60px;">Qty</th>
    <th style="text-align:right;width:110px;">Unit Price</th>
    <th style="text-align:right;width:110px;">Total</th>
  </tr></thead>
  <tbody>${lineRows}</tbody>
</table>
<div class="totals">
  <div class="row"><span>Subtotal</span><span>${fmtAed(quotation.subtotal)}</span></div>
  ${parseFloat(quotation.discount ?? "0") > 0 ? `<div class="row" style="color:#e67700;"><span>Discount</span><span>− ${fmtAed(quotation.discount)}</span></div>` : ""}
  <div class="row"><span>VAT (${quotation.tax_rate ?? 5}%)</span><span>${fmtAed(quotation.tax_amount)}</span></div>
  <div class="row total-row"><span>Total</span><span>${fmtAed(quotation.total)}</span></div>
</div>
${quotation.notes ? `<div style="margin-top:24px;padding:14px 16px;background:#f8f9fa;border-radius:8px;"><h4 style="margin:0 0 6px;font-size:11px;text-transform:uppercase;letter-spacing:0.05em;color:#888;">Notes</h4><p style="margin:0;font-size:14px;white-space:pre-wrap;">${quotation.notes}</p></div>` : ""}
<div class="footer">Thank you for your business. This quotation is valid for 30 days.</div>
</body></html>`;

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(html);
  } catch (e: any) {
    console.error("GET /quotations/:id/pdf", e);
    res.status(500).json({ error: e.message });
  }
});

/* ─── POST /quotations/:id/send ───────────────────────────────────────────── */
router.post("/:id/send", async (req, res) => {
  try {
    const channels = selectedChannels(req.body);
    if (!channels) return res.status(400).json({ error: 'Select channels as ["whatsapp", "email"]; at least one is required' });
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const [quotation] = await db
      .update(quotationsTable)
      .set({ sent_at: sql`COALESCE(${quotationsTable.sent_at}, ${new Date()})`, updated_at: new Date() })
      .where(and(eq(quotationsTable.id, req.params.id), eq(quotationsTable.tenant_id, tenant.id)))
      .returning();

    if (!quotation) return res.status(404).json({ error: "Quotation not found" });
    const context = { tenantId: tenant.id, documentType: "quotation" as const, documentId: quotation.id };

    const [client] = quotation.client_id
      ? await db.select({ name: clientsTable.name, email: clientsTable.email, phone: clientsTable.phone, whatsapp: clientsTable.whatsapp })
          .from(clientsTable).where(and(eq(clientsTable.id, quotation.client_id), eq(clientsTable.tenant_id, tenant.id))).limit(1)
      : [null];

    let emailResult = null;

    const lines = (await db.execute(sql`
      SELECT description, type, qty::text, unit_price::text, discount::text, line_total::text
      FROM quote_line_items WHERE quotation_id = ${quotation.id} ORDER BY sort_order
    `)).rows as { description: string; type: string; qty: string; unit_price: string; discount: string; line_total: string }[];

    let vehicleInfo: string | undefined;
    if (quotation.vehicle_id) {
      const [v] = await db.select({ make: vehiclesTable.make, model: vehiclesTable.model, plate: vehiclesTable.plate })
        .from(vehiclesTable).where(eq(vehiclesTable.id, quotation.vehicle_id)).limit(1);
      if (v) vehicleInfo = [v.make, v.model, v.plate].filter(Boolean).join(" ");
    }

    // APP_URL (https://www.ceeda.me in production) must take priority — the bare
    // ceeda.me domain is not served, and REPLIT_DOMAINS is unreliable for prod URLs.
    const baseUrl = process.env.APP_URL
      ?? (process.env.REPLIT_DEV_DOMAIN
        ? `https://${process.env.REPLIT_DEV_DOMAIN}`
        : "https://www.ceeda.me");
    const approveToken = generateQuoteActionToken(quotation.id, "approve", String(quotation.sent_at!.getTime()));
    const rejectToken = generateQuoteActionToken(quotation.id, "reject", String(quotation.sent_at!.getTime()));
    const approveUrl = `${baseUrl}/api/quotations/email-action?token=${approveToken}&tenant=${slug}`;
    const rejectUrl = `${baseUrl}/api/quotations/email-action?token=${rejectToken}&tenant=${slug}`;

    if (channels.email && client?.email) {
      const html = quotationEmailHtml({
        shopName: tenant.name ?? "Workshop",
        logoUrl: absoluteAssetUrl(tenant.logo_url),
        quoteRef: quotation.ref,
        clientName: client.name ?? "Customer",
        total: quotation.total ?? "0",
        currency: tenant.currency ?? "AED",
        expiresAt: quotation.expires_at?.toISOString() ?? null,
        subtotal: quotation.subtotal ?? undefined,
        discount: quotation.discount ?? undefined,
        taxRate: quotation.tax_rate ?? undefined,
        taxAmount: quotation.tax_amount ?? undefined,
        lineItems: lines,
        vehicleInfo,
        notes: quotation.notes,
        approveUrl,
        rejectUrl,
        advanceType: quotation.advance_type ?? undefined,
        advanceAmount: quotation.advance_amount ?? undefined,
      });
      emailResult = await sendDocumentChannel(context, "email", client.email, () => sendEmail({
        to: client.email!,
        subject: `Quotation ${quotation.ref} from ${tenant.name ?? "Workshop"}`,
        html,
        tenantId: tenant.id,
        shopName: tenant.name ?? "Workshop",
      }));
    }

    let whatsappResult: Awaited<ReturnType<typeof sendDocumentChannel>> | null = null;
    if (channels.whatsapp && (client?.whatsapp || client?.phone)) {
      const smsBody = quotationSmsBody({
        shopName: tenant.name ?? "Workshop",
        quoteRef: quotation.ref,
        clientName: client.name ?? "Customer",
        total: quotation.total ?? "0",
        currency: tenant.currency ?? "AED",
        approveUrl,
        rejectUrl,
      });
      const meta = {
        to: client.whatsapp || client.phone!,
        body: smsBody,
        template: buildCustomerWhatsApp("quote", {
          shopName: tenant.name ?? "Workshop", reference: quotation.ref, clientName: client.name ?? "Customer",
          total: quotation.total ?? "0", currency: tenant.currency ?? "AED", approveUrl, rejectUrl,
        }).template,
        tenantId: tenant.id,
        event: "quote" as const,
        clientId: quotation.client_id,
        relatedType: "quotation" as const,
        relatedId: quotation.id,
      };
      whatsappResult = await sendDocumentChannel(context, "whatsapp", meta.to, () => sendWhatsApp(meta));
    }

    if (channels.email && !emailResult) emailResult = await sendDocumentChannel(context, "email", null, async () => ({ success: false }));
    if (channels.whatsapp && !whatsappResult) whatsappResult = await sendDocumentChannel(context, "whatsapp", null, async () => ({ success: false }));
    if (emailResult?.success || whatsappResult?.success) {
      const [updated] = await db.update(quotationsTable).set({
        status: sql`CASE WHEN ${quotationsTable.status} = 'draft' THEN 'sent'::quote_status ELSE ${quotationsTable.status} END`,
        updated_at: new Date(),
      }).where(and(eq(quotationsTable.id, quotation.id), eq(quotationsTable.tenant_id, tenant.id), eq(quotationsTable.sent_at, quotation.sent_at!))).returning();
      Object.assign(quotation, updated);
    }
    res.json({
      results: [whatsappResult, emailResult].filter(Boolean),
      quotation, sent: Boolean(emailResult?.success || whatsappResult?.success), emailSent: emailResult?.success ?? false,
      whatsappSent: whatsappResult?.success ?? false,
      whatsappError: channels.whatsapp && !whatsappResult
        ? "Customer has no WhatsApp or phone number"
        : whatsappResult && !whatsappResult.success ? whatsappResult.reason : null,
    });
  } catch (e: any) {
    console.error("POST /quotations/:id/send", e);
    res.status(500).json({ error: "Could not complete the quotation send. Check sent history before retrying." });
  }
});

router.get("/:id/sent-history", async (req, res) => {
  try {
    const tenant = await resolveTenant((req.query.tenant as string) ?? "demo-workshop");
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });
    const [document] = await db.select({ id: quotationsTable.id }).from(quotationsTable)
      .where(and(eq(quotationsTable.id, req.params.id), eq(quotationsTable.tenant_id, tenant.id))).limit(1);
    if (!document) return res.status(404).json({ error: "Quotation not found" });
    return res.json(await documentHistory({ tenantId: tenant.id, documentType: "quotation", documentId: document.id }));
  } catch (e) {
    console.error("GET /quotations/:id/sent-history", e);
    return res.status(500).json({ error: "Could not load sent history" });
  }
});

/* ─── POST /quotations/:id/approve ───────────────────────────────────────── */
router.post("/:id/approve", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const quotation = await approveCurrentQuotation(req.params.id, tenant.id);

    if (!quotation) return res.status(404).json({ error: "Quotation not found" });
    res.json({ quotation });
  } catch (e: any) {
    if (e instanceof QuotationRevisionError) return res.status(e.status).json({ error: e.message });
    console.error("POST /quotations/:id/approve", e);
    res.status(500).json({ error: e.message });
  }
});

/* ─── POST /quotations/:id/reject ────────────────────────────────────────── */
router.post("/:id/reject", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const { note } = req.body;
    const now = new Date();
    const updates: Record<string, any> = { status: "rejected", rejected_at: now, updated_at: now };
    if (note) updates.notes = note;

    const [quotation] = await db
      .update(quotationsTable)
      .set(updates)
      .where(and(eq(quotationsTable.id, req.params.id), eq(quotationsTable.tenant_id, tenant.id)))
      .returning();

    if (!quotation) return res.status(404).json({ error: "Quotation not found" });

    const [job] = await db.select({ id: jobsTable.id, status: jobsTable.status })
      .from(jobsTable)
      .where(and(eq(jobsTable.quotation_id, quotation.id), eq(jobsTable.tenant_id, tenant.id)))
      .limit(1);

    if (job) {
      const cancellationNote = note ? `Quotation rejected: ${note}` : "Quotation rejected by customer";
      await db.update(jobsTable)
        .set({ status: "cancelled", cancellation_note: cancellationNote, updated_at: now })
        .where(eq(jobsTable.id, job.id));

      await db.insert(jobStatusHistoryTable).values({
        job_id: job.id,
        tenant_id: tenant.id,
        from_status: job.status,
        to_status: "cancelled",
        note: cancellationNote,
        created_at: now,
      });
    }

    res.json({ quotation });
  } catch (e: any) {
    console.error("POST /quotations/:id/reject", e);
    res.status(500).json({ error: e.message });
  }
});

/* ─── POST /quotations/:id/revert-to-sent ─────────────────────────────────── */
router.post("/:id/revert-to-sent", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const [quotation] = await db
      .update(quotationsTable)
      .set({ status: "sent", approved_at: null, rejected_at: null, updated_at: new Date() })
      .where(and(eq(quotationsTable.id, req.params.id), eq(quotationsTable.tenant_id, tenant.id)))
      .returning();

    if (!quotation) return res.status(404).json({ error: "Quotation not found" });
    res.json({ quotation });
  } catch (e: any) {
    console.error("POST /quotations/:id/revert-to-sent", e);
    res.status(500).json({ error: e.message });
  }
});

/* ─── POST /quotations/:id/convert ───────────────────────────────────────── */
router.post("/:id/convert", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const result = await withTenantSeqLock(tenant.id, async tx => {
    const [qt] = await tx
      .select().from(quotationsTable)
      .where(and(eq(quotationsTable.id, req.params.id), eq(quotationsTable.tenant_id, tenant.id)))
      .limit(1);
    if (!qt) return { error: "Quotation not found", status: 404 };
    if (qt.status !== "approved") return { error: "Only approved quotations can be converted to jobs", status: 400 };
    if (qt.converted_job_id) return { error: "Already converted", status: 400, job_id: qt.converted_job_id };
    await reserveJobAllowance(tx, tenant.id);

    // Fetch line items to copy as job parts
    const lines = await tx
      .select().from(quoteLineItemsTable)
      .where(eq(quoteLineItemsTable.quotation_id, qt.id));

    // Generate job ref
    const [{ seq }] = await tx
      .select({ seq: sql<number>`cast(coalesce(max(seq), 0) + 1 as int)` })
      .from(jobsTable)
      .where(eq(jobsTable.tenant_id, tenant.id));

    const year   = new Date().getFullYear();
    const jobRef = `JC-${year}-${String(seq).padStart(4, "0")}`;

    const { priority = "normal", bay, customer_concern, technician_id } = req.body;

    const [job] = await tx
      .insert(jobsTable)
      .values({
        tenant_id:        tenant.id,
        seq,
        ref:              jobRef,
        quotation_id:     qt.id,
        booking_id:       qt.booking_id || null,
        client_id:        qt.client_id  || null,
        vehicle_id:       qt.vehicle_id || null,
        advisor_id:       qt.advisor_id || null,
        technician_id:    technician_id || null,
        status:           "waiting",
        priority,
        bay:              bay || null,
        customer_concern: customer_concern || qt.notes || null,
        internal_note:    qt.internal_note || null,
      })
      .returning();

    // Mark quotation as converted
    await tx
      .update(quotationsTable)
      .set({ converted_job_id: job.id, updated_at: new Date() })
      .where(eq(quotationsTable.id, qt.id));

    return { job, quotation_ref: qt.ref };
    });
    if ("error" in result) return res.status(result.status!).json({ error: result.error, job_id: result.job_id });
    res.status(201).json(result);
  } catch (e: any) {
    if (respondJobLimit(e, res)) return;
    console.error("POST /quotations/:id/convert", e);
    res.status(500).json({ error: e.message });
  }
});

/* ─── DELETE /quotations/:id ─────────────────────────────────────────────── */
router.delete("/:id", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    await db.delete(quotationsTable)
      .where(and(eq(quotationsTable.id, req.params.id), eq(quotationsTable.tenant_id, tenant.id)));
    res.json({ ok: true });
  } catch (e: any) {
    console.error("DELETE /quotations/:id", e);
    res.status(500).json({ error: e.message });
  }
});

export default router;
