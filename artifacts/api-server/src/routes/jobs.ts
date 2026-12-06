import { Router } from "express";
import { queueDeliveryThankYou } from "../services/deliveryThankYou.js";
import { drainCustomerEmails } from "../services/customerEmails.js";
import { deliveryFeedbackRecord } from "../lib/deliveryFeedback.js";
import { requireExpressCompletion } from "../lib/expressCompletion.js";
import { reserveJobAllowance, respondJobLimit } from "../lib/jobAllowance";
import { updateWorkTimer, isInspectionLog } from "../lib/workTimer.js";
import { sql, eq, and, or, not, asc, desc, ilike, isNull, inArray, gte } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  db, tenantsTable, clientsTable, vehiclesTable, usersTable,
  quotationsTable, quoteLineItemsTable, bookingsTable, bookingActivityTable,
  jobsTable, jobStatusHistoryTable, jobAssignmentsTable,
  jobTimeLogsTable, jobPartsTable, jobPhotosTable, jobNotesTable,
  catalogItemsTable, quoteAdvancePaymentsTable,
  invoicesTable, invoiceLineItemsTable, paymentsTable,
} from "@workspace/db";
import { getCachedTenantBySlug } from "../lib/authCache.js";
import { retryOnSeqConflict, withTenantSeqLock } from "../lib/seqInsert.js";
import { sendWhatsApp, jobStatusSmsBody, NOTIFIABLE_JOB_STATUSES } from "../services/sms.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import type { AuthRequest } from "../middleware/requireTenant.js";
import { notifyCustomerEvent } from "../services/customerEmails.js";
import { normalizeJobNoteMedia } from "../lib/jobNoteMedia.js";
import jobCheckInsRouter from "./jobCheckIns.js";
import expressWorkSummaryRouter from "./expressWorkSummary.js";
import { parseCheckIn } from "../lib/jobCheckIn.js";
import { checkInvoiceNeedsSync } from "../services/invoiceSync.js";
import { JobDeliveryBlocked, requirePaidDeliveryInvoice } from "../lib/jobDeliveryPolicy.js";
import { HandoverError, parseHandover, parseHandoverInput, saveHandoverSignature, type HandoverRecord } from "../lib/jobHandover.js";
import { approvalChanges, quotationItemsMatch, QuotationRevisionError, withJobQuoteRevision } from "../services/quotationRevision.js";
import { UpdateJobStageBody, UpdateJobDetailsBody, DispatchApprovedJobWorkParams } from "@workspace/api-zod";
import { applyJobMileage, MileageError } from "../lib/jobMileage.js";
import { isBackwardMove, JobTransitionBlocked, parseComebackLink, requireStageTransition } from "../lib/jobTransitionPolicy.js";
import jobComebacksRouter from "./jobComebacks.js";
import { getWorkDispatch, workDispatchNote } from "../lib/workDispatch.js";
import { ensureInspectionQuotation } from "../services/jobQuotation.js";
import { invalidTenantReference } from "../lib/tenantReferences.js";
import jobInspectionOverride from "./jobInspectionOverride.js";
import { requireManualInspection, inspectionWorkflow } from "../lib/inspectionWorkflow.js";

const router = Router();
router.use(jobInspectionOverride);
router.use(jobComebacksRouter);
router.use("/:id/check-in", jobCheckInsRouter);
router.use("/:id/work-summary", expressWorkSummaryRouter);

// Customer's delivery handover signature (private image, this workshop only).
router.get("/:id/handover/signature", async (req: AuthRequest, res) => {
  try {
    const actor = req.user;
    if (!actor) return res.status(401).json({ error: "Sign in to continue" });
    if (actor.role === "technician") return res.status(403).json({ error: "Access denied" });
    if (!/^[0-9a-f-]{36}$/i.test(String(req.params.id))) return res.status(400).json({ error: "Invalid job" });
    const [row] = await db.select({ note: jobNotesTable.note }).from(jobNotesTable).where(and(
      eq(jobNotesTable.job_id, String(req.params.id)), eq(jobNotesTable.tenant_id, actor.tenantId), eq(jobNotesTable.type, "delivery_handover"))).limit(1);
    const record = parseHandover(row?.note);
    if (!record) return res.status(404).json({ error: "Signature not found" });
    const file = await objectStorageService.getObjectEntityFile(record.signature);
    const response = await objectStorageService.downloadObject(file);
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.send(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    req.log.warn({ err: error }, "Could not load handover signature");
    return res.status(404).json({ error: "Signature unavailable" });
  }
});
const objectStorageService = new ObjectStorageService();

/* ─── helpers ─────────────────────────────────────────────────────────────── */

async function resolveTenant(slug: string) {
  return getCachedTenantBySlug(slug);
}

const VALID_STATUSES = ["new", "waiting", "in_progress", "waiting_parts", "on_hold", "qc", "completed", "invoiced", "paid", "delivered", "cancelled"] as const;
type JobStatus = typeof VALID_STATUSES[number];

router.post("/:id/dispatch-work", async (req: AuthRequest, res) => {
  const params = DispatchApprovedJobWorkParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: "Invalid Job Card ID." }); return; }
  const actor = req.user;
  if (!actor || !["owner", "admin", "service_advisor"].includes(actor.role)) {
    res.status(403).json({ error: "Only workshop managers can send approved work to a technician." }); return;
  }
  try {
    const workDispatch = await db.transaction(async tx => {
      const [job] = await tx.select().from(jobsTable).where(and(
        eq(jobsTable.id, params.data.id), eq(jobsTable.tenant_id, actor.tenantId),
      )).for("update");
      if (!job) throw new QuotationRevisionError("Job not found.", 404);
      if (job.type !== "service_job" || job.status !== "qc") throw new QuotationRevisionError("Only Job Cards in Estimation can be sent to start work.");
      if (!job.technician_id || !job.bay?.trim()) throw new QuotationRevisionError("Assign a technician and bay first.");
      const [quote] = job.quotation_id ? await tx.select().from(quotationsTable).where(and(
        eq(quotationsTable.id, job.quotation_id), eq(quotationsTable.tenant_id, actor.tenantId),
      )).for("update") : [];
      if (quote?.status !== "approved") throw new QuotationRevisionError("Obtain current customer approval before sending work to the technician.");
      const parts = await tx.select().from(jobPartsTable).where(and(eq(jobPartsTable.job_id, job.id), eq(jobPartsTable.tenant_id, actor.tenantId)));
      const lines = await tx.select().from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quotation_id, quote.id));
      if (!quotationItemsMatch(parts, lines)) throw new QuotationRevisionError("The job scope changed. Obtain fresh customer approval.");
      const existing = await getWorkDispatch(tx, job, quote);
      if (existing) return existing;
      const [event] = await tx.insert(jobStatusHistoryTable).values({
        tenant_id: actor.tenantId, job_id: job.id, from_status: "qc", to_status: "qc",
        changed_by: actor.id, note: workDispatchNote(quote),
      }).returning();
      return { sent_at: event.created_at, sent_by: actor.id };
    });
    res.json({ workDispatch });
  } catch (error) {
    if (error instanceof QuotationRevisionError) { res.status(error.status).json({ error: error.message }); return; }
    console.error("POST /jobs/:id/dispatch-work", error);
    res.status(500).json({ error: "Could not send work to the technician." });
  }
});

/* ─── GET /jobs ───────────────────────────────────────────────────────────── */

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
    const techId = req.query.technician_id as string | undefined;
    const typeFilter = req.query.type as string | undefined;
    const bookingIdFilter = req.query.booking_id as string | undefined;

    const advisorAlias = alias(usersTable, "adv");
    const techAlias    = alias(usersTable, "tech");
    const qcAlias      = alias(usersTable, "qcu");

    const conditions = [
      eq(jobsTable.tenant_id, tenant.id),
    ];

    if (status && VALID_STATUSES.includes(status as JobStatus)) {
      conditions.push(typeFilter === "express_job" && status === "waiting"
        ? inArray(jobsTable.status, ["waiting", "on_hold"])
        : typeFilter === "express_job" && status === "completed"
          ? inArray(jobsTable.status, ["completed", "invoiced", "paid"])
          : eq(jobsTable.status, status as JobStatus));
    }
    if (techId) {
      conditions.push(eq(jobsTable.technician_id, techId));
    }
    if (typeFilter) {
      if (typeFilter === "service_job") {
        conditions.push(or(eq(jobsTable.type, "service_job"), isNull(jobsTable.type))!);
      } else {
        conditions.push(eq(jobsTable.type, typeFilter));
      }
    }
    if (bookingIdFilter) {
      conditions.push(eq(jobsTable.booking_id, bookingIdFilter));
    }
    if (q) {
      conditions.push(
        or(
          ilike(jobsTable.ref, `%${q}%`),
          ilike(jobsTable.customer_concern, `%${q}%`),
          ilike(clientsTable.name, `%${q}%`),
          ilike(vehiclesTable.plate, `%${q}%`),
        )!,
      );
    }

    const where = and(...conditions);

    const [jobs, [{ total }]] = await Promise.all([
      db
        .select({
          id:             jobsTable.id,
          ref:            jobsTable.ref,
          seq:            jobsTable.seq,
          type:           jobsTable.type,
          status:         jobsTable.status,
          priority:       jobsTable.priority,
          bay:            jobsTable.bay,
          started_at:     jobsTable.started_at,
          completed_at:   jobsTable.completed_at,
          customer_concern: jobsTable.customer_concern,
          scheduled_date: jobsTable.scheduled_date,
          mileage_in:     jobsTable.mileage_in,
          created_at:     jobsTable.created_at,
          updated_at:     jobsTable.updated_at,
          client_id:      jobsTable.client_id,
          client_name:    clientsTable.name,
          client_phone:   clientsTable.phone,
          vehicle_id:     jobsTable.vehicle_id,
          plate_number:   vehiclesTable.plate,
          make:           vehiclesTable.make,
          model:          vehiclesTable.model,
          year:           vehiclesTable.year,
          color:          vehiclesTable.color,
          advisor_id:     jobsTable.advisor_id,
          advisor_name:   advisorAlias.name,
          technician_id:  jobsTable.technician_id,
          technician_name: techAlias.name,
          quotation_id:   jobsTable.quotation_id,
          booking_id:     jobsTable.booking_id,
        })
        .from(jobsTable)
        .leftJoin(clientsTable, eq(jobsTable.client_id, clientsTable.id))
        .leftJoin(vehiclesTable, eq(jobsTable.vehicle_id, vehiclesTable.id))
        .leftJoin(advisorAlias, eq(jobsTable.advisor_id, advisorAlias.id))
        .leftJoin(techAlias, eq(jobsTable.technician_id, techAlias.id))
        .leftJoin(qcAlias, eq(jobsTable.qc_by, qcAlias.id))
        .where(where)
        .orderBy(desc(jobsTable.created_at))
        .limit(limit)
        .offset(offset),

      db
        .select({ total: sql<number>`count(*)::int` })
        .from(jobsTable)
        .leftJoin(clientsTable, eq(jobsTable.client_id, clientsTable.id))
        .leftJoin(vehiclesTable, eq(jobsTable.vehicle_id, vehiclesTable.id))
        .where(where),
    ]);

    return res.json({ data: jobs, total, page, limit });
  } catch (err) {
    console.error("GET /jobs", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ─── GET /jobs/kanban ──────────────────────────────────────────────────────
   Returns { waiting: [...], in_progress: [...], waiting_parts: [...],
             on_hold: [...], qc: [...], completed: [...] }
─────────────────────────────────────────────────────────────────────────── */

/* Kanban safety caps:
   - Delivered jobs only show the last 14 days since their latest update.
     They accumulate forever; the kanban board only needs recent history.
   - Hard cap of 300 rows total across all lanes as a backstop.
   - Response includes meta.capped=true if the cap was hit so the UI can warn users. */
const KANBAN_TERMINAL_STATUSES = ["delivered"] as const;
const KANBAN_TERMINAL_DAYS = 14;
const KANBAN_ROW_LIMIT = 300;

router.get("/kanban", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const typeFilter = req.query.type as string | undefined;
    const advisorAlias = alias(usersTable, "adv");
    const techAlias    = alias(usersTable, "tech");

    const terminalCutoff = new Date(Date.now() - KANBAN_TERMINAL_DAYS * 24 * 60 * 60 * 1000);

    const jobs = await db
      .select({
        id:           jobsTable.id,
        ref:          jobsTable.ref,
        type:         jobsTable.type,
        status:       jobsTable.status,
        priority:     jobsTable.priority,
        bay:          jobsTable.bay,
        started_at:   jobsTable.started_at,
        created_at:   jobsTable.created_at,
        customer_concern: jobsTable.customer_concern,
        client_name:  clientsTable.name,
        plate_number: vehiclesTable.plate,
        make:         vehiclesTable.make,
        model:        vehiclesTable.model,
        color:        vehiclesTable.color,
        advisor_name: advisorAlias.name,
        technician_id: jobsTable.technician_id,
        technician_name: techAlias.name,
      })
      .from(jobsTable)
      .leftJoin(clientsTable, and(eq(jobsTable.client_id, clientsTable.id), eq(clientsTable.tenant_id, jobsTable.tenant_id)))
      .leftJoin(vehiclesTable, and(eq(jobsTable.vehicle_id, vehiclesTable.id), eq(vehiclesTable.tenant_id, jobsTable.tenant_id)))
      .leftJoin(advisorAlias, eq(jobsTable.advisor_id, advisorAlias.id))
      .leftJoin(techAlias, eq(jobsTable.technician_id, techAlias.id))
      .where(and(
        eq(jobsTable.tenant_id, tenant.id),
        // Terminal lanes: only the last 14 days to keep the result set bounded.
        // Active lanes: always included regardless of age.
        or(
          not(inArray(jobsTable.status, [...KANBAN_TERMINAL_STATUSES])),
          gte(jobsTable.updated_at, terminalCutoff),
        )!,
        ...(typeFilter
          ? typeFilter === "service_job"
            ? [or(eq(jobsTable.type, "service_job"), isNull(jobsTable.type))!]
            : [eq(jobsTable.type, typeFilter)]
          : []),
      ))
      .orderBy(sql`case when ${jobsTable.status} in ('delivered','cancelled') then 1 else 0 end`, desc(jobsTable.updated_at))
      .limit(KANBAN_ROW_LIMIT);

    const lanes: Record<string, typeof jobs> = {
      new: [], waiting: [], in_progress: [], waiting_parts: [],
      on_hold: [], qc: [], completed: [], invoiced: [], paid: [], delivered: [],
    };
    for (const j of jobs) {
      if (lanes[j.status]) lanes[j.status].push(j);
    }

    return res.json({
      ...lanes,
      meta: {
        capped: jobs.length === KANBAN_ROW_LIMIT,
        terminal_cutoff_days: KANBAN_TERMINAL_DAYS,
      },
    });
  } catch (err) {
    console.error("GET /jobs/kanban", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ─── GET /jobs/:id ──────────────────────────────────────────────────────── */

router.get("/:id", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const advisorAlias = alias(usersTable, "adv");
    const techAlias    = alias(usersTable, "tech");
    const qcAlias      = alias(usersTable, "qcu");

    const [job] = await db
      .select({
        id:              jobsTable.id,
        ref:             jobsTable.ref,
        seq:             jobsTable.seq,
        type:            jobsTable.type,
        status:          jobsTable.status,
        priority:        jobsTable.priority,
        bay:             jobsTable.bay,
        started_at:      jobsTable.started_at,
        completed_at:    jobsTable.completed_at,
        qc_at:           jobsTable.qc_at,
        mileage_in:      jobsTable.mileage_in,
        mileage_out:     jobsTable.mileage_out,
        scheduled_date:  jobsTable.scheduled_date,
        customer_concern: jobsTable.customer_concern,
        technician_note: jobsTable.technician_note,
        qc_note:           jobsTable.qc_note,
        internal_note:     jobsTable.internal_note,
        cancellation_note: jobsTable.cancellation_note,
        created_at:      jobsTable.created_at,
        updated_at:      jobsTable.updated_at,
        client_id:       jobsTable.client_id,
        client_name:     clientsTable.name,
        client_phone:    clientsTable.phone,
        client_email:    clientsTable.email,
        vehicle_id:      jobsTable.vehicle_id,
        plate_number:    vehiclesTable.plate,
        make:            vehiclesTable.make,
        model:           vehiclesTable.model,
        year:            vehiclesTable.year,
        color:           vehiclesTable.color,
        vin:              vehiclesTable.vin,
        vehicle_mileage:  vehiclesTable.mileage,
        fuel_type:        vehiclesTable.fuel_type,
        advisor_id:      jobsTable.advisor_id,
        advisor_name:    advisorAlias.name,
        advisor_phone:   advisorAlias.phone,
        technician_id:   jobsTable.technician_id,
        technician_name: techAlias.name,
        qc_by:           jobsTable.qc_by,
        qc_by_name:      qcAlias.name,
        quotation_id:         jobsTable.quotation_id,
        booking_id:           jobsTable.booking_id,
        source_inspection_id: jobsTable.source_inspection_id,
      })
      .from(jobsTable)
      .leftJoin(clientsTable, and(eq(jobsTable.client_id, clientsTable.id), eq(clientsTable.tenant_id, jobsTable.tenant_id)))
      .leftJoin(vehiclesTable, and(eq(jobsTable.vehicle_id, vehiclesTable.id), eq(vehiclesTable.tenant_id, jobsTable.tenant_id)))
      .leftJoin(advisorAlias, eq(jobsTable.advisor_id, advisorAlias.id))
      .leftJoin(techAlias, eq(jobsTable.technician_id, techAlias.id))
      .leftJoin(qcAlias, eq(jobsTable.qc_by, qcAlias.id))
      .where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.tenant_id, tenant.id)))
      .limit(1);

    if (!job) return res.status(404).json({ error: "Job not found" });

    const changedByAlias = alias(usersTable, "changer");
    const asgTechAlias   = alias(usersTable, "asgtech");

    // Resolve the parent in this tenant before reading its child rows. Legacy
    // cross-tenant links must not disclose either quotation data or payments.
    // Every child read runs in one parallel batch. Quotation children are
    // joined to a quotation in this tenant, so legacy cross-tenant links stay hidden.
    const quotationId = job.quotation_id;
    const ownedQuotation = and(eq(quotationsTable.id, quotationId ?? ""), eq(quotationsTable.tenant_id, tenant.id));
    const [quotation, invRows, statusHistory, assignments, timeLogs, parts, photos, quoteLines, advancePayments, inspectionParts, inspectionJob, notes] = await Promise.all([
      quotationId
        ? db.select().from(quotationsTable).where(ownedQuotation).limit(1)
        : Promise.resolve([] as (typeof quotationsTable.$inferSelect)[]),

      db
        .select({
          id:                 invoicesTable.id,
          ref:                invoicesTable.ref,
          status:             invoicesTable.status,
          subtotal:           invoicesTable.subtotal,
          discount:           invoicesTable.discount,
          tax_rate:           invoicesTable.tax_rate,
          tax_amount:         invoicesTable.tax_amount,
          total:              invoicesTable.total,
          paid_amount:        invoicesTable.paid_amount,
          advance_from_quotation: invoicesTable.advance_from_quotation,
          notes:              invoicesTable.notes,
          due_at:             invoicesTable.due_at,
          sent_at:            invoicesTable.sent_at,
          paid_at:            invoicesTable.paid_at,
          created_at:         invoicesTable.created_at,
          stripe_payment_url: invoicesTable.stripe_payment_url,
        })
        .from(invoicesTable)
        .where(and(eq(invoicesTable.job_id, job.id), eq(invoicesTable.tenant_id, tenant.id)))
        .orderBy(desc(invoicesTable.created_at)),

      db
        .select({
          id:          jobStatusHistoryTable.id,
          from_status: jobStatusHistoryTable.from_status,
          to_status:   jobStatusHistoryTable.to_status,
          note:        jobStatusHistoryTable.note,
          created_at:  jobStatusHistoryTable.created_at,
          changed_by_name: changedByAlias.name,
        })
        .from(jobStatusHistoryTable)
        .leftJoin(changedByAlias, eq(jobStatusHistoryTable.changed_by, changedByAlias.id))
        .where(eq(jobStatusHistoryTable.job_id, job.id))
        .orderBy(jobStatusHistoryTable.created_at),

      db
        .select({
          id:              jobAssignmentsTable.id,
          technician_id:   jobAssignmentsTable.technician_id,
          technician_name: asgTechAlias.name,
          technician_email: asgTechAlias.email,
          is_lead:         jobAssignmentsTable.is_lead,
          notes:           jobAssignmentsTable.notes,
          assigned_at:     jobAssignmentsTable.assigned_at,
          released_at:     jobAssignmentsTable.released_at,
        })
        .from(jobAssignmentsTable)
        .leftJoin(asgTechAlias, eq(jobAssignmentsTable.technician_id, asgTechAlias.id))
        .where(and(eq(jobAssignmentsTable.job_id, job.id), isNull(jobAssignmentsTable.released_at)))
        .orderBy(jobAssignmentsTable.assigned_at),

      db
        .select()
        .from(jobTimeLogsTable)
        .where(eq(jobTimeLogsTable.job_id, job.id))
        .orderBy(desc(jobTimeLogsTable.started_at)),

      db
        .select()
        .from(jobPartsTable)
        .where(eq(jobPartsTable.job_id, job.id))
        .orderBy(jobPartsTable.sort_order),

      db
        .select()
        .from(jobPhotosTable)
        .where(eq(jobPhotosTable.job_id, job.id))
        .orderBy(jobPhotosTable.created_at),

      // Quotation line items (for sync-status comparison)
      quotationId
        ? db.select({ line: quoteLineItemsTable }).from(quoteLineItemsTable)
            .innerJoin(quotationsTable, eq(quotationsTable.id, quoteLineItemsTable.quotation_id))
            .where(and(eq(quoteLineItemsTable.quotation_id, quotationId), ownedQuotation))
            .orderBy(quoteLineItemsTable.sort_order).then(rows => rows.map(r => r.line))
        : Promise.resolve([]),

      // Quotation advance payments
      quotationId
        ? db.select({ payment: quoteAdvancePaymentsTable }).from(quoteAdvancePaymentsTable)
            .innerJoin(quotationsTable, eq(quotationsTable.id, quoteAdvancePaymentsTable.quotation_id))
            .where(and(eq(quoteAdvancePaymentsTable.quotation_id, quotationId), ownedQuotation))
            .orderBy(quoteAdvancePaymentsTable.paid_at).then(rows => rows.map(r => r.payment))
        : Promise.resolve([]),

      // Source inspection parts (read-only reference for service jobs)
      job.source_inspection_id
        ? db.select().from(jobPartsTable).where(and(eq(jobPartsTable.job_id, job.source_inspection_id), eq(jobPartsTable.tenant_id, tenant.id))).orderBy(jobPartsTable.sort_order)
        : Promise.resolve([]),

      // Source inspection job (for tech notes)
      job.source_inspection_id
        ? db.select({ technician_note: jobsTable.technician_note, ref: jobsTable.ref })
            .from(jobsTable).where(and(eq(jobsTable.id, job.source_inspection_id), eq(jobsTable.tenant_id, tenant.id))).limit(1)
        : Promise.resolve([]),

      // Technician notes log
      db
        .select({
          id:             jobNotesTable.id,
          note:           jobNotesTable.note,
          type:           jobNotesTable.type,
          media:          jobNotesTable.media,
          created_by:     jobNotesTable.created_by,
          created_by_name: usersTable.name,
          created_at:     jobNotesTable.created_at,
        })
        .from(jobNotesTable)
        .leftJoin(usersTable, eq(jobNotesTable.created_by, usersTable.id))
        .where(and(eq(jobNotesTable.job_id, job.id), eq(jobNotesTable.tenant_id, tenant.id)))
        .orderBy(asc(jobNotesTable.created_at)),
    ]);

    const totalMinutes = timeLogs.reduce((acc, l) => acc + (l.minutes ?? 0), 0);
    const normalizedNotes = notes.map(note => ({
      ...note,
      media: normalizeJobNoteMedia(note.media),
    }));

    // ── Quotation out-of-sync detection ────────────────────────────────────
    // Include zero-priced work and duplicate items in the approved scope.
    let quotationOutOfSync = false;
    if (quotation[0]) {
      quotationOutOfSync = !quotationItemsMatch(parts as any[], quoteLines as any[]);
    }

    const qtTotalPaid = (advancePayments as any[]).reduce((s: number, p: any) => s + parseFloat(p.amount ?? "0"), 0);
    const qtBalance = quotation[0] ? parseFloat(quotation[0].total ?? "0") - qtTotalPaid : 0;

    const invoiceIds = invRows.map(inv => inv.id);
    const [invoiceLines, invoicePayments, workDispatch] = await Promise.all([
      invoiceIds.length
        ? db.select().from(invoiceLineItemsTable).where(inArray(invoiceLineItemsTable.invoice_id, invoiceIds)).orderBy(invoiceLineItemsTable.sort_order)
        : Promise.resolve([] as (typeof invoiceLineItemsTable.$inferSelect)[]),
      invoiceIds.length
        ? db.select().from(paymentsTable).where(inArray(paymentsTable.invoice_id, invoiceIds)).orderBy(desc(paymentsTable.paid_at))
        : Promise.resolve([] as (typeof paymentsTable.$inferSelect)[]),
      getWorkDispatch(db, { ...job, tenant_id: tenant.id }, quotation[0]),
    ]);
    const invoices = invRows.map(inv => ({
      ...inv,
      lineItems: invoiceLines.filter(line => line.invoice_id === inv.id),
      payments: invoicePayments.filter(payment => payment.invoice_id === inv.id),
    }));

    return res.json({
      job,
      statusHistory,
      assignments,
      timeLogs,
      inspectionWorkflow: inspectionWorkflow(job, statusHistory, timeLogs),
      totalMinutes,
      parts,
      photos,
      quotation: quotation[0] ?? null,
      quotationOutOfSync,
      workDispatch,
      quotationChanges: quotation[0] ? approvalChanges(notes, quotation[0].id) : [],
      quoteLineItems: quoteLines,
      quoteAdvancePayments: advancePayments,
      quoteTotalPaid: qtTotalPaid,
      quoteBalance: qtBalance,
      inspectionParts,
      inspectionTechNote: (inspectionJob as any[])[0]?.technician_note ?? null,
      inspectionRef:      (inspectionJob as any[])[0]?.ref ?? null,
      checkIn: parseCheckIn(notes.find(note => note.type === "check_in")?.note),
      handover: (() => { const h = parseHandover(notes.find(note => note.type === "delivery_handover")?.note); return h && { ...h, signature: undefined }; })(),
      deliveryFeedback: (() => {
        try {
          const parsed = deliveryFeedbackRecord.safeParse(JSON.parse(notes.find(n => n.type === "delivery_feedback")?.note ?? "null"));
          return parsed.success ? parsed.data : null;
        } catch { return null; }
      })(),
      comebackLinks: notes.filter(note => note.type === "comeback_link").map(note => parseComebackLink(note.note)).filter(Boolean),
      workSummary: notes.find(note => note.type === "work_summary")?.note ?? null,
      inspectionSummary: notes.find(note => note.type === "inspection_summary")?.note ?? null,
      techNotes: normalizedNotes.filter(note => !["report", "check_in", "quotation_revision", "comeback_link", "delivery_handover", "delivery_feedback", "delivery_feedback_alert", "delivery_feedback_alert_read", "work_summary"].includes(note.type)),
      reportNotes: normalizedNotes.filter(note => note.type === "report"),
      invoices,
    });
  } catch (err) {
    console.error("GET /jobs/:id", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ─── POST /jobs/:id/notes ───────────────────────────────────────────────── */

router.post("/:id/notes", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const { note, created_by, type, media } = req.body as {
      note: string;
      created_by?: string;
      type?: string;
      media?: Array<{ url: string; kind: "image" | "video" }>;
    };
    const trimmedNote = (note ?? "").trim();
    const cleanMedia = Array.isArray(media)
      ? media
          .filter((m) => m && typeof m.url === "string" && m.url.length > 0)
          .map((m) => ({ url: m.url, kind: m.kind === "video" ? "video" as const : "image" as const }))
      : [];
    if (!trimmedNote && cleanMedia.length === 0) {
      return res.status(400).json({ error: "Add a note or at least one attachment" });
    }

    const inserted = await withJobQuoteRevision(String(req.params.id), tenant.id, (req as AuthRequest).user?.id, async tx => {
    const [row] = await tx.insert(jobNotesTable).values({
      job_id:     req.params.id,
      tenant_id:  tenant.id,
      note:       trimmedNote || (cleanMedia.length === 1 ? `(${cleanMedia[0].kind})` : `(${cleanMedia.length} attachments)`),
      type:       type === "report" ? "report" : "technician",
      media:      cleanMedia,
      created_by: (req as AuthRequest).user?.id || null,
    }).returning();
    return row;
    });

    const author = inserted.created_by
      ? await db.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, inserted.created_by)).limit(1)
      : [];

    const tenantId = (req as AuthRequest).user?.tenantId;
    if (tenantId && cleanMedia.length > 0) {
      await Promise.allSettled(
        cleanMedia.map((m) =>
          objectStorageService.tryClaimObjectEntityAclPolicy(m.url, {
            owner: tenantId,
            visibility: "private",
          })
        )
      );
    }

    return res.status(201).json({
      ...inserted,
      created_by_name: author[0]?.name ?? null,
    });
  } catch (err) {
    if (err instanceof QuotationRevisionError) return res.status(err.status).json({ error: err.message });
    console.error("POST /jobs/:id/notes", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ─── DELETE /jobs/:id/notes/:noteId ──────────────────────────────────────── */
router.delete("/:id/notes/:noteId", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const deleted = await withJobQuoteRevision(String(req.params.id), tenant.id, (req as AuthRequest).user?.id, async tx => {
    const [row] = await tx.delete(jobNotesTable)
      .where(and(
        eq(jobNotesTable.id, req.params.noteId),
        eq(jobNotesTable.job_id, req.params.id),
        eq(jobNotesTable.tenant_id, tenant.id),
        not(inArray(jobNotesTable.type, ["check_in", "quotation_revision", "comeback_link", "work_summary", "delivery_feedback_alert", "delivery_feedback_alert_read"])),
      ))
      .returning();
    return row;
    });

    if (!deleted) return res.status(404).json({ error: "Note not found" });
    return res.json({ ok: true });
  } catch (err) {
    if (err instanceof QuotationRevisionError) return res.status(err.status).json({ error: err.message });
    console.error("DELETE /jobs/:id/notes/:noteId", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ─── POST /jobs ─────────────────────────────────────────────────────────── */

router.post("/", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const {
      client_id, vehicle_id, quotation_id, booking_id,
      advisor_id, technician_id, priority, bay,
      customer_concern, internal_note, mileage_in, type: requestedType,
      scheduled_date,
    } = req.body as Record<string, string>;
    const type = requestedType === "quick_repair" ? "express_job" : requestedType;

    const validPriority = (["low", "normal", "high", "urgent"] as const).includes(priority as "low" | "normal" | "high" | "urgent")
      ? (priority as "low" | "normal" | "high" | "urgent")
      : "normal";

    const actor = (req as AuthRequest).user;
    if (!actor) return res.status(401).json({ error: "Sign in required." });
    if (type === "express_job" && quotation_id) return res.status(400).json({error:"Express Jobs do not use quotations or customer approval."});
    const invalidLink = await invalidTenantReference(tenant.id, {
      client_id, vehicle_id, quotation_id, booking_id, advisor_id, technician_id,
    });
    if (invalidLink) return res.status(400).json({ error: `Invalid ${invalidLink} for this workshop` });
    const job = await withTenantSeqLock(tenant.id, async tx => {
    await reserveJobAllowance(tx, tenant.id);
    const [{ seq }] = await tx.select({ seq: sql<number>`cast(coalesce(max(seq),0)+1 as int)` })
      .from(jobsTable).where(eq(jobsTable.tenant_id, tenant.id));
    const year = new Date().getFullYear();
    const prefix = type === "inspection" ? "Insp" : type === "quick_repair" ? "QR" : type === "express_job" ? "EJ" : "JC";
    const ref = `${prefix}-${year}-${String(seq).padStart(4, "0")}`;
    const [job] = await tx
      .insert(jobsTable)
      .values({
        tenant_id:    tenant.id,
        seq,
        ref,
        type:         type || null,
        client_id:    client_id   || null,
        vehicle_id:   vehicle_id  || null,
        quotation_id: quotation_id || null,
        booking_id:   booking_id  || null,
        advisor_id:   advisor_id  || null,
        technician_id: technician_id || null,
        priority:     validPriority,
        bay:          bay ?? null,
        scheduled_date:   scheduled_date ?? null,
        customer_concern: customer_concern ?? null,
        internal_note:    internal_note ?? null,
        mileage_in:       mileage_in ?? null,
        status:       type === "express_job" ? "waiting" : "new",
      })
      .returning();
    if (mileage_in !== undefined && mileage_in !== "") {
      const reading = await applyJobMileage(tx, { ...job, mileage_in: null }, tenant.id, actor, { ...req.body, mileage_in });
      await tx.update(jobsTable).set(reading.patch).where(eq(jobsTable.id, job.id));
      Object.assign(job, reading.patch);
    }
    return job;
    });

    const initialStatus = job.status;
    await db.insert(jobStatusHistoryTable).values({
      job_id:    job.id,
      tenant_id: tenant.id,
      to_status: initialStatus,
      note:      "Job created",
    });

    if (technician_id) {
      await db.insert(jobAssignmentsTable).values({
        job_id:       job.id,
        tenant_id:    tenant.id,
        technician_id,
        is_lead:      "true",
      });
    }

    if (type === "quick_repair" && !quotation_id) {
      const quotation = await retryOnSeqConflict(() => withTenantSeqLock(tenant.id, async (tx) => {
        const [{ qSeq }] = await tx
          .select({ qSeq: sql<number>`cast(coalesce(max(seq), 0) + 1 as int)` })
          .from(quotationsTable)
          .where(eq(quotationsTable.tenant_id, tenant.id));
        const qYear = new Date().getFullYear();
        const qRef  = `QT-${qYear}-${String(qSeq).padStart(4, "0")}`;

        const [row] = await tx
          .insert(quotationsTable)
          .values({
            tenant_id:  tenant.id,
            seq:        qSeq,
            ref:        qRef,
            client_id:  client_id  || undefined,
            vehicle_id: vehicle_id || undefined,
            advisor_id: advisor_id || undefined,
            tax_rate:   "5.00",
            status:     "draft",
            notes:      null,
          })
          .returning();
        return row;
      }));

      await db.update(jobsTable)
        .set({ quotation_id: quotation.id, updated_at: new Date() })
        .where(eq(jobsTable.id, job.id));

      job.quotation_id = quotation.id;
    }

    return res.status(201).json({ job });
  } catch (err) {
    if (err instanceof MileageError) return res.status(err.status).json({ error: err.message, code: err.code });
    if (respondJobLimit(err, res)) return;
    console.error("POST /jobs", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ─── PUT /jobs/:id ──────────────────────────────────────────────────────── */

router.put("/:id", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const actor = (req as AuthRequest).user;
    if (!actor) return res.status(401).json({ error: "Sign in required." });
    const parsed = UpdateJobDetailsBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Check the mileage and job details." });
    const {
      advisor_id, technician_id, priority, bay,
      customer_concern, technician_note, qc_note, internal_note,
      scheduled_date,
    } = parsed.data;
    const result = await db.transaction(async tx => {
      const [existing] = await tx.select().from(jobsTable)
        .where(and(eq(jobsTable.id, String(req.params.id)), eq(jobsTable.tenant_id, tenant.id))).for("update");
      if (!existing) throw new MileageError("Job not found.", "job_not_found", 404);
      if (existing.quotation_id && !["owner","admin"].includes(actor.role) &&
        ((technician_note !== undefined && technician_note !== existing.technician_note) ||
         (qc_note !== undefined && qc_note !== existing.qc_note))) {
        const [approved] = await tx.select({status:quotationsTable.status,approved_at:quotationsTable.approved_at})
          .from(quotationsTable).where(and(eq(quotationsTable.id,existing.quotation_id),eq(quotationsTable.tenant_id,tenant.id))).for("update");
        if (approved?.status === "approved" || approved?.approved_at) throw new QuotationRevisionError("Inspection is approved. Only an Admin or Owner can change it.",403);
      }
      const mileage = await applyJobMileage(tx, existing, tenant.id, actor, parsed.data);
      const [job] = await tx
      .update(jobsTable)
      .set({
        advisor_id:       advisor_id === "" ? null : advisor_id ?? undefined,
        technician_id:    technician_id === "" ? null : technician_id ?? undefined,
        priority:         priority         ?? undefined,
        bay:              bay              ?? undefined,
        customer_concern: customer_concern ?? undefined,
        technician_note:  technician_note  ?? undefined,
        qc_note:          qc_note          ?? undefined,
        internal_note:    internal_note    ?? undefined,
        ...mileage.patch,
        scheduled_date:   scheduled_date === "" ? null : scheduled_date ?? undefined,
        updated_at:       new Date(),
      })
      .where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.tenant_id, tenant.id)))
      .returning();
      return { job, ...(mileage.vehicleMileage !== undefined ? { vehicleMileage: mileage.vehicleMileage } : {}), mileageHistory: mileage.mileageHistory };
    });
    return res.json(result);
  } catch (err) {
    if (err instanceof QuotationRevisionError) return res.status(err.status).json({ error: err.message });
    if (err instanceof MileageError) return res.status(err.status).json({ error: err.message, code: err.code });
    console.error("PUT /jobs/:id", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ─── DELETE /jobs/:id ───────────────────────────────────────────────────── */

router.delete("/:id", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const [existing] = await db
      .select({ id: jobsTable.id })
      .from(jobsTable)
      .where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.tenant_id, tenant.id)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: "Job not found" });

    await db.delete(jobPhotosTable).where(and(eq(jobPhotosTable.job_id, req.params.id), eq(jobPhotosTable.tenant_id, tenant.id)));
    await db.delete(jobPartsTable).where(and(eq(jobPartsTable.job_id, req.params.id), eq(jobPartsTable.tenant_id, tenant.id)));
    await db.delete(jobTimeLogsTable).where(and(eq(jobTimeLogsTable.job_id, req.params.id), eq(jobTimeLogsTable.tenant_id, tenant.id)));
    await db.delete(jobAssignmentsTable).where(and(eq(jobAssignmentsTable.job_id, req.params.id), eq(jobAssignmentsTable.tenant_id, tenant.id)));
    await db.delete(jobStatusHistoryTable).where(and(eq(jobStatusHistoryTable.job_id, req.params.id), eq(jobStatusHistoryTable.tenant_id, tenant.id)));
    await db.delete(jobsTable).where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.tenant_id, tenant.id)));

    return res.json({ ok: true });
  } catch (err) {
    console.error("DELETE /jobs/:id", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ─── POST /jobs/:id/convert-to-job ──────────────────────────────────────── */

router.post("/:id/convert-to-job", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const result = await withTenantSeqLock(tenant.id, async tx => {
    const [inspection] = await tx
      .select()
      .from(jobsTable)
      .where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.tenant_id, tenant.id)))
      .limit(1);

    if (!inspection) return { error: "Inspection not found", status: 404 };
    if (inspection.type !== "inspection") return { error: "Job is not an inspection", status: 400 };
    const [converted] = await tx.select({ id: jobsTable.id }).from(jobsTable)
      .where(and(eq(jobsTable.source_inspection_id, inspection.id), eq(jobsTable.tenant_id, tenant.id))).limit(1);
    if (converted) return { error: "Inspection already converted", status: 409 };
    await reserveJobAllowance(tx, tenant.id);

    const [{ seq }] = await tx
      .select({ seq: sql<number>`coalesce(max(seq), 0) + 1` })
      .from(jobsTable)
      .where(eq(jobsTable.tenant_id, tenant.id));

    const year = new Date().getFullYear();
    const ref  = `JC-${year}-${String(seq).padStart(4, "0")}`;

    const [newJob] = await tx
      .insert(jobsTable)
      .values({
        tenant_id:            tenant.id,
        seq,
        ref,
        type:                 "service_job",
        client_id:            inspection.client_id,
        vehicle_id:           inspection.vehicle_id,
        advisor_id:           inspection.advisor_id,
        technician_id:        inspection.technician_id,
        priority:             inspection.priority,
        bay:                  inspection.bay,
        customer_concern:     inspection.customer_concern,
        internal_note:        inspection.internal_note,
        mileage_in:           inspection.mileage_in,
        status:               "new",
        source_inspection_id: inspection.id,
      })
      .returning();

    // Mark the inspection as converted
    await tx.update(jobsTable)
      .set({ updated_at: new Date() })
      .where(eq(jobsTable.id, inspection.id));

    await tx.insert(jobStatusHistoryTable).values({
      job_id:    newJob.id,
      tenant_id: tenant.id,
      to_status: "new",
      note:      `Converted from inspection ${inspection.ref}`,
    });

    return { job: newJob };
    });
    if ("error" in result) return res.status(result.status!).json({ error: result.error });
    return res.status(201).json(result);
  } catch (err) {
    if (respondJobLimit(err, res)) return;
    console.error(err);
    return res.status(500).json({ error: "Server error" });
  }
});

/* ─── POST /jobs/:id/status ──────────────────────────────────────────────── */

router.post("/:id/status", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const [existing] = await db
      .select({ id: jobsTable.id, status: jobsTable.status, quotation_id: jobsTable.quotation_id, type: jobsTable.type })
      .from(jobsTable)
      .where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.tenant_id, tenant.id)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: "Job not found" });

    const actor = (req as AuthRequest).user;
    if (!actor) return res.status(401).json({ error: "Sign in required." });
    const parsed = UpdateJobStageBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid stage change details." });
    const { status, note, cancellation_note, confirmed, expected_status, force_start } = parsed.data;
    if (force_start) {
      if (!["owner", "admin"].includes(actor.role)) return res.status(403).json({ error: "Only an Admin or Owner can force start work." });
      if (!note?.trim()) return res.status(400).json({ error: "A reason is required to force start work." });
      if (status !== "in_progress" || expected_status !== "qc" || confirmed !== true)
        return res.status(400).json({ error: "Confirm Force Start Work for a Job Card awaiting technician start." });
    }
    const changed_by = actor.id;
    const [existingInvoice] = await db.select({ id: invoicesTable.id }).from(invoicesTable)
      .where(and(eq(invoicesTable.job_id, existing.id), eq(invoicesTable.tenant_id, tenant.id))).limit(1);
    const checkTransition = (from: string, invoiced: boolean) => requireStageTransition({
      from, to: status, type: existing.type, role: actor.role, invoiced,
      confirmed, reason: note, expectedStatus: expected_status,
    });
    checkTransition(existing.status, !!existingInvoice);
    const rewinding = isBackwardMove(existing.status, status, existing.type);
    if (status === "cancelled" && !cancellation_note?.trim())
      return res.status(400).json({ error: "Enter a reason for cancelling this job.", code: "cancellation_reason_required" });

    if (!VALID_STATUSES.includes(status)) {
      return res.status(400).json({ error: `Invalid status. Must be one of: ${VALID_STATUSES.join(", ")}` });
    }

    if (existing.status === "new" && status !== "cancelled" && existing.type !== "inspection" && existing.type !== "quick_repair") {
      const [signed] = await db.select({ note: jobNotesTable.note }).from(jobNotesTable).where(and(
        eq(jobNotesTable.job_id, existing.id), eq(jobNotesTable.tenant_id, tenant.id), eq(jobNotesTable.type, "check_in"))).limit(1);
      if (status !== "waiting" || !parseCheckIn(signed?.note)) {
        return res.status(409).json({ error: "Complete the vehicle check-in form before moving this job card.", code: "check_in_required" });
      }
    }

    if (status === "in_progress" && existing.status === "qc" && existing.type !== "quick_repair") {
      if (existing.quotation_id) {
        const [q] = await db.select({ status: quotationsTable.status }).from(quotationsTable).where(eq(quotationsTable.id, existing.quotation_id)).limit(1);
        if (!q || q.status !== "approved") {
          return res.status(400).json({ error: "Quotation must be approved before starting work" });
        }
      } else {
        return res.status(400).json({ error: "A quotation must be created and approved before starting work" });
      }
    }

    const now = new Date();
    const updates: Partial<typeof jobsTable.$inferInsert> = {
      status,
      updated_at: now,
    };

    if (!rewinding && status === "in_progress" && !existing.status.includes("in_progress")) {
      updates.started_at = now;
    }
    if (!rewinding && status === "completed") {
      updates.completed_at = now;
    }
    if (!rewinding && status === "qc") {
      updates.qc_at = now;
      if (changed_by) updates.qc_by = changed_by;

      const zeroPriceParts = await db.select()
        .from(jobPartsTable)
        .where(and(
          eq(jobPartsTable.job_id, req.params.id!),
          eq(jobPartsTable.tenant_id, tenant.id),
          eq(jobPartsTable.unit_price, "0.00"),
        ));

      if (zeroPriceParts.length > 0) {
        const catalogItems = await db.select()
          .from(catalogItemsTable)
          .where(eq(catalogItemsTable.tenant_id, tenant.id));

        await withJobQuoteRevision(existing.id, tenant.id, (req as AuthRequest).user?.id, async (db) => {
        for (const part of zeroPriceParts) {
          const match = catalogItems.find(c =>
            c.name.toLowerCase() === part.description.toLowerCase() ||
            (c.sku && part.part_number && c.sku.toLowerCase() === part.part_number.toLowerCase())
          );
          if (match && parseFloat(match.unit_price) > 0) {
            const price = parseFloat(match.unit_price);
            const qty = parseFloat(part.qty);
            await db.update(jobPartsTable)
              .set({
                unit_price: price.toFixed(2),
                line_total: (qty * price).toFixed(2),
              })
              .where(eq(jobPartsTable.id, part.id));
          }
        }
        });
      }
    }
    if (status === "cancelled") {
      updates.cancellation_note = cancellation_note!.trim();
    }

    // Job Cards are handed over with a signed checklist (payment, condition, keys, customer rating).
    let handover: HandoverRecord | null = null;
    if (["service_job", "express_job"].includes(existing.type ?? "") && status === "delivered" && existing.status !== "delivered") {
      const input = parseHandoverInput(req.body?.handover, existing.type === "express_job");
      const [invoice] = await db.select({ status: invoicesTable.status }).from(invoicesTable)
        .where(and(eq(invoicesTable.job_id, existing.id), eq(invoicesTable.tenant_id, tenant.id)))
        .orderBy(desc(invoicesTable.created_at), desc(invoicesTable.id)).limit(1);
      requirePaidDeliveryInvoice(invoice);
      let signature: string;
      try { signature = await saveHandoverSignature(objectStorageService, input.signature, tenant.id); }
      catch (e) { req.log.error({ err: e }, "Could not store handover signature"); return res.status(503).json({ error: "The signature could not be saved. Please retry; the vehicle has not been marked delivered." }); }
      handover = {
        version: 1, ...(existing.type === "service_job" ? { conditionConfirmed: true as const } : {}), keysReturned: true,
        rating: input.rating, feedback: input.feedback, signature,
        recordedAt: now.toISOString(), recordedBy: actor.id, recordedByName: actor.name ?? null,
      };
    }

    let estimationQuotation: typeof quotationsTable.$inferSelect | undefined;
    const job = await retryOnSeqConflict(() => db.transaction(async tx => {
      const [current] = await tx.select().from(jobsTable)
        .where(and(eq(jobsTable.id, existing.id), eq(jobsTable.tenant_id, tenant.id))).for("update");
      if (!current) throw new JobTransitionBlocked("Job not found.", "job_not_found", 404);
      const [currentInvoice] = await tx.select({ id: invoicesTable.id }).from(invoicesTable)
        .where(and(eq(invoicesTable.job_id, existing.id), eq(invoicesTable.tenant_id, tenant.id))).limit(1);
      checkTransition(current.status, !!currentInvoice);
      if (force_start && (current.type !== "service_job" || current.status !== "qc" || !current.technician_id || !current.bay?.trim())) {
        throw new JobTransitionBlocked("Only assigned Job Cards awaiting technician start can be force started.", "force_start_unavailable");
      }
      if (current.type === "service_job" && current.status === "waiting" && status === "on_hold" && (!current.technician_id || !current.bay?.trim())) {
        throw new JobTransitionBlocked("Assign a technician and bay first.", "technician_and_bay_required");
      }
      if (current.type === "express_job") {
        if (status === "on_hold" && current.status === "waiting") {
          const [intake] = await tx.select({note:jobNotesTable.note}).from(jobNotesTable).where(and(
            eq(jobNotesTable.job_id,current.id),eq(jobNotesTable.tenant_id,tenant.id),eq(jobNotesTable.type,"check_in"))).limit(1);
          if (!parseCheckIn(intake?.note)) throw new JobTransitionBlocked("Complete the vehicle check-in form before inspection.","check_in_required");
        }
        if (status === "completed") await requireExpressCompletion(tx, current.id, tenant.id);
        if (status === "invoiced" && !currentInvoice) throw new JobTransitionBlocked("Create the invoice before moving to Invoiced.","invoice_required");
      }
      if (existing.type === "service_job" && status === "in_progress") {
        const [lockedJob] = await tx.select().from(jobsTable)
          .where(and(eq(jobsTable.id, existing.id), eq(jobsTable.tenant_id, tenant.id))).for("update");
        if (!lockedJob.quotation_id) throw new QuotationRevisionError("Create and approve a quotation before starting work.");
        const [quote] = await tx.select().from(quotationsTable)
          .where(and(eq(quotationsTable.id, lockedJob.quotation_id), eq(quotationsTable.tenant_id, tenant.id))).for("update");
        if (!quote || quote.status !== "approved") throw new QuotationRevisionError("Items have changed. Review the revised Draft quotation and obtain customer re-approval before starting work.");
        const parts = await tx.select().from(jobPartsTable).where(and(eq(jobPartsTable.job_id, existing.id), eq(jobPartsTable.tenant_id, tenant.id)));
        const lines = await tx.select().from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quotation_id, quote.id));
        if (!quotationItemsMatch(parts, lines)) throw new QuotationRevisionError("Job items differ from the approved quotation. Sync the quotation and obtain customer re-approval before starting work.");
        if (force_start && !await getWorkDispatch(tx, current, quote))
          throw new JobTransitionBlocked("Assign to Start before forcing work to start.", "work_dispatch_required");
      }
      if (["service_job","express_job"].includes(existing.type ?? "") && (status === "delivered" || status === "paid")) {
        // Serialize delivery with changes to this job and its latest invoice.
        await tx.select({ id: jobsTable.id }).from(jobsTable)
          .where(and(eq(jobsTable.id, existing.id), eq(jobsTable.tenant_id, tenant.id))).for("update");
        const [invoice] = await tx.select().from(invoicesTable)
          .where(and(eq(invoicesTable.job_id, existing.id), eq(invoicesTable.tenant_id, tenant.id)))
          .orderBy(desc(invoicesTable.created_at), desc(invoicesTable.id)).limit(1).for("update");
        requirePaidDeliveryInvoice(invoice, invoice ? await checkInvoiceNeedsSync(invoice, tenant.id, tx) : false);
      }
      // Commit the stage and its quotation together, just like technician submission.
      // A separate client request can race the stage response and leave the Send action missing.
      if (!rewinding && current.type !== "express_job" && status === "qc" && current.status === "on_hold") {
        await requireManualInspection(tx, current);
        estimationQuotation = (await ensureInspectionQuotation(tx, tenant.id, current.id, changed_by)).quotation;
      }
      await updateWorkTimer(tx,current,status,current.technician_id??null,now);
      const [updated] = await tx.update(jobsTable).set(updates as any)
        .where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.tenant_id, tenant.id))).returning();
      await tx.insert(jobStatusHistoryTable).values({
        job_id: updated.id, tenant_id: tenant.id, from_status: current.status as any,
        to_status: status, note: force_start ? `Force Start Work by ${actor.name}: ${note!.trim()}` : handover ? `Vehicle handed over; customer signed (rating ${handover.rating}/5).` : note?.trim() ?? null, changed_by,
      });
      if (handover) {
        await tx.insert(jobNotesTable).values({ job_id: updated.id, tenant_id: tenant.id, type: "delivery_handover", note: JSON.stringify(handover), media: [], created_by: changed_by });
        await queueDeliveryThankYou(tx, updated.id, tenant.id, handover.recordedAt);
      }
      if (status === "delivered" && ["service_job", "express_job"].includes(updated.type ?? "") && updated.booking_id) {
        // Delivery closes the linked booking.
        const [open] = await tx.select({ status: bookingsTable.status }).from(bookingsTable)
          .where(and(eq(bookingsTable.id, updated.booking_id), eq(bookingsTable.tenant_id, tenant.id))).for("update");
        if (open && ["confirmed", "checked_in", "in_progress"].includes(open.status)) {
          await tx.update(bookingsTable).set({ status: "completed", updated_at: now })
            .where(and(eq(bookingsTable.id, updated.booking_id), eq(bookingsTable.tenant_id, tenant.id)));
          await tx.insert(bookingActivityTable).values({
            tenant_id: tenant.id, booking_id: updated.booking_id, type: "status_changed",
            from_status: open.status, to_status: "completed", created_by: changed_by,
            note: "Vehicle delivered on the linked Job Card",
          });
        }
      }
      if (status === "cancelled" && current.status !== "cancelled" && updated.booking_id) {
        // Cancelling the Job Card cancels its linked booking, with the same reason.
        const [open] = await tx.select({ status: bookingsTable.status }).from(bookingsTable)
          .where(and(eq(bookingsTable.id, updated.booking_id), eq(bookingsTable.tenant_id, tenant.id))).for("update");
        if (open && !["cancelled", "completed", "no_show"].includes(open.status)) {
          const reason = cancellation_note!.trim();
          await tx.update(bookingsTable).set({ status: "cancelled", cancellation_note: reason, updated_at: now })
            .where(and(eq(bookingsTable.id, updated.booking_id), eq(bookingsTable.tenant_id, tenant.id)));
          await tx.insert(bookingActivityTable).values({
            tenant_id: tenant.id, booking_id: updated.booking_id, type: "status_changed",
            from_status: open.status, to_status: "cancelled", created_by: changed_by,
            note: `Job Card ${updated.ref} cancelled: ${reason}`,
          });
        }
      }
      return updated;
    }));

    // Delivery is already committed; provider latency/failure must not block the handover response.
    if (handover) void drainCustomerEmails().catch(() => {
      req.log.warn("Thank-you email remains queued for the customer email worker");
    });

    // When marking as completed with a note, also save it as a report job_note
    // so it appears in the invoice "Job Report" section.
    if (!rewinding && status === "completed" && note?.trim()) {
      await db.insert(jobNotesTable).values({
        job_id:    job.id,
        tenant_id: tenant.id,
        note:      note.trim(),
        type:      "report",
        created_by: changed_by ?? null,
      });
    }

    if (!rewinding && status === "completed" && existing.status !== "completed") {
      await notifyCustomerEvent({
        event: "vehicle_ready", kind: "job", id: job.id, tenantId: tenant.id,
        version: job.completed_at?.toISOString() ?? now.toISOString(),
      });
    }

    // Notify customer on meaningful status changes (gated by tenant_settings.notifications.job_status)
    // The dedicated vehicle_ready notification owns completed, avoiding duplicate collection messages.
    const notifyStatusChange = async () => {
    if (!rewinding && status !== "completed" && NOTIFIABLE_JOB_STATUSES.has(status) && status !== existing.status && job.client_id) {
      const [client] = await db
        .select({ name: clientsTable.name, phone: clientsTable.phone, whatsapp: clientsTable.whatsapp })
        .from(clientsTable)
        .where(eq(clientsTable.id, job.client_id))
        .limit(1);

      if (client?.whatsapp || client?.phone) {
        let vehicleInfo: string | undefined;
        if (job.vehicle_id) {
          const [v] = await db
            .select({ make: vehiclesTable.make, model: vehiclesTable.model, plate: vehiclesTable.plate })
            .from(vehiclesTable)
            .where(eq(vehiclesTable.id, job.vehicle_id))
            .limit(1);
          if (v) vehicleInfo = [v.make, v.model, v.plate].filter(Boolean).join(" ");
        }

        const body = jobStatusSmsBody({
          shopName:    tenant.name ?? "Workshop",
          jobRef:      job.ref ?? job.id,
          clientName:  client.name ?? "Customer",
          status,
          vehicleInfo,
          note,
        });
        const meta = {
          to:           client.whatsapp || client.phone!,
          body,
          tenantId:     tenant.id,
          event:        "job_status" as const,
          clientId:     job.client_id,
          relatedType:  "job" as const,
          relatedId:    job.id,
          sentByUserId: changed_by ?? null,
        };
        await sendWhatsApp(meta);
      }
    }
    };
    if (status === "qc") {
      // The committed estimate must not wait for the messaging provider's timeout/retry.
      void notifyStatusChange().catch(err => req.log.error({ err }, "Estimation status notification failed"));
    } else {
      await notifyStatusChange();
    }

    return res.json({ job, ...(estimationQuotation ? { quotation: estimationQuotation } : {}) });
  } catch (err) {
    if (err instanceof JobTransitionBlocked) return res.status(err.status).json({ error: err.message, code: err.code });
    if (err instanceof QuotationRevisionError) return res.status(err.status).json({ error: err.message, code: "quotation_reapproval_required" });
    if (err instanceof JobDeliveryBlocked) return res.status(409).json({ error: err.message, code: err.code });
    if (err instanceof HandoverError) return res.status(400).json({ error: err.message, code: err.code });
    console.error("POST /jobs/:id/status", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ─── POST /jobs/:id/assign ─────────────────────────────────────────────── */

router.post("/:id/assign", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const { technician_id, is_lead, notes, assigned_by } = req.body as Record<string, string>;
    if (!technician_id) return res.status(400).json({ error: "technician_id is required" });

    const assignment = await db.transaction(async tx => {
    const [existing] = await tx.select({id:jobsTable.id}).from(jobsTable)
      .where(and(eq(jobsTable.id,String(req.params.id)),eq(jobsTable.tenant_id,tenant.id))).for("update");
    if(!existing) throw new JobTransitionBlocked("Job not found.","job_not_found",404);
    const [technician] = await tx.select({id:usersTable.id}).from(usersTable).where(and(
      eq(usersTable.id,technician_id),eq(usersTable.tenant_id,tenant.id),eq(usersTable.is_active,true),isNull(usersTable.deleted_at)));
    if(!technician) throw new JobTransitionBlocked("Team member not found.","technician_not_found",404);
    const [assignment] = await tx
      .insert(jobAssignmentsTable)
      .values({
        job_id:       req.params.id,
        tenant_id:    tenant.id,
        technician_id,
        is_lead:      is_lead === "true" ? "true" : "false",
        notes:        notes ?? null,
        assigned_by:  assigned_by ?? null,
      })
      .onConflictDoNothing()
      .returning();

    if (is_lead === "true") {
      await tx
        .update(jobsTable)
        .set({ technician_id, updated_at: new Date() })
        .where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.tenant_id, tenant.id)));
    }
    return assignment;
    });
    return res.status(201).json({ assignment });
  } catch (err) {
    if(err instanceof JobTransitionBlocked) return res.status(err.status).json({error:err.message});
    console.error("POST /jobs/:id/assign", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ─── DELETE /jobs/:id/assign/:assignmentId ──────────────────────────────── */

router.delete("/:id/assign/:assignmentId", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    await db.transaction(async tx => {
    const [job] = await tx.select({technician_id:jobsTable.technician_id}).from(jobsTable)
      .where(and(eq(jobsTable.id,String(req.params.id)),eq(jobsTable.tenant_id,tenant.id))).for("update");
    if(!job) throw new JobTransitionBlocked("Job not found.","job_not_found",404);
    const [released] = await tx
      .update(jobAssignmentsTable)
      .set({ released_at: new Date() })
      .where(and(
        eq(jobAssignmentsTable.id, req.params.assignmentId),
        eq(jobAssignmentsTable.job_id, req.params.id),
        eq(jobAssignmentsTable.tenant_id, tenant.id),
      )).returning({technician_id:jobAssignmentsTable.technician_id});
    if(released && job.technician_id===released.technician_id) {
      const active=await tx.select({technician_id:jobAssignmentsTable.technician_id,is_lead:jobAssignmentsTable.is_lead})
        .from(jobAssignmentsTable).where(and(eq(jobAssignmentsTable.job_id,String(req.params.id)),eq(jobAssignmentsTable.tenant_id,tenant.id),isNull(jobAssignmentsTable.released_at))).for("update");
      if(!active.some(a=>a.technician_id===released.technician_id)) await tx.update(jobsTable)
        .set({technician_id:active.find(a=>a.is_lead==="true")?.technician_id??null,updated_at:new Date()})
        .where(and(eq(jobsTable.id,String(req.params.id)),eq(jobsTable.tenant_id,tenant.id)));
    }
    });
    return res.json({ ok: true });
  } catch (err) {
    if(err instanceof JobTransitionBlocked) return res.status(err.status).json({error:err.message});
    console.error("DELETE /jobs/:id/assign/:assignmentId", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ─── POST /jobs/:id/time (start or stop timer) ─────────────────────────── */

router.post("/:id/time", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const { action, technician_id, notes } = req.body as {
      action: "start" | "stop";
      technician_id?: string;
      notes?: string;
    };

    if (!["start", "stop"].includes(action)) {
      return res.status(400).json({ error: "action must be 'start' or 'stop'" });
    }

    if (action === "start") {
      const [log] = await db
        .insert(jobTimeLogsTable)
        .values({
          job_id:       req.params.id,
          tenant_id:    tenant.id,
          technician_id: technician_id ?? null,
          started_at:   new Date(),
          notes:        notes ?? null,
        })
        .returning();
      return res.status(201).json({ log });
    } else {
      const [openLog] = await db
        .select()
        .from(jobTimeLogsTable)
        .where(and(
          eq(jobTimeLogsTable.job_id, req.params.id),
          isNull(jobTimeLogsTable.ended_at),
        ))
        .orderBy(desc(jobTimeLogsTable.started_at))
        .limit(1);

      if (!openLog) return res.status(404).json({ error: "No open timer found" });

      const endedAt = new Date();
      const minutes = Math.round((endedAt.getTime() - new Date(openLog.started_at).getTime()) / 60000);

      const [log] = await db
        .update(jobTimeLogsTable)
        .set({ ended_at: endedAt, minutes, notes: isInspectionLog(openLog) ? openLog.notes : notes ?? openLog.notes })
        .where(eq(jobTimeLogsTable.id, openLog.id))
        .returning();

      return res.json({ log });
    }
  } catch (err) {
    console.error("POST /jobs/:id/time", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ─── POST /jobs/:id/parts ───────────────────────────────────────────────── */

router.post("/:id/parts", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const [jobExists] = await db.select({ id: jobsTable.id }).from(jobsTable)
      .where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.tenant_id, tenant.id))).limit(1);
    if (!jobExists) return res.status(404).json({ error: "Job not found" });

    const { description, part_number, qty, unit_price, added_by } = req.body as Record<string, string>;
    if (!description) return res.status(400).json({ error: "description is required" });
    const catalogId = req.body.catalog_item_id;
    if (catalogId != null) {
      if (typeof catalogId !== "string" || !/^[0-9a-f-]{36}$/i.test(catalogId)) return res.status(400).json({ error: "Select a valid catalog item." });
      const [catalogItem] = await db.select({ id: catalogItemsTable.id }).from(catalogItemsTable)
        .where(and(eq(catalogItemsTable.id, catalogId), eq(catalogItemsTable.tenant_id, tenant.id))).limit(1);
      if (!catalogItem) return res.status(400).json({ error: "The catalog item does not belong to this workshop." });
    }

    const qtyNum   = parseFloat(qty   ?? "1");
    const priceNum = parseFloat(unit_price ?? "0");
    if (!Number.isFinite(qtyNum) || qtyNum <= 0 || qtyNum > 99_999) {
      return res.status(400).json({ error: "Invalid quantity" });
    }
    if (!Number.isFinite(priceNum) || priceNum < 0 || priceNum > 99_999_999) {
      return res.status(400).json({ error: "Invalid unit price" });
    }
    const total    = (qtyNum * priceNum).toFixed(2);

    const part = await withJobQuoteRevision(req.params.id, tenant.id, (req as AuthRequest).user?.id, async (db) => {
    const [inspectionJob] = await db.select().from(jobsTable).where(and(eq(jobsTable.id, String(req.params.id)), eq(jobsTable.tenant_id, tenant.id)));
    if (inspectionJob) await requireManualInspection(db, inspectionJob);
    const [{ maxSort }] = await db
      .select({ maxSort: sql<number>`coalesce(max(sort_order), 0)` })
      .from(jobPartsTable)
      .where(eq(jobPartsTable.job_id, req.params.id));

    const [part] = await db
      .insert(jobPartsTable)
      .values({
        job_id:      req.params.id,
        tenant_id:   tenant.id,
        description,
        catalog_item_id: catalogId ?? null,
        part_number: part_number ?? null,
        qty:         qtyNum.toString(),
        unit_price:  priceNum.toString(),
        line_total:  total,
        sort_order:  maxSort + 1,
        added_by:    added_by ?? null,
      })
      .returning();

    const [job] = await db.select({ quotation_id: jobsTable.quotation_id })
      .from(jobsTable).where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.tenant_id, tenant.id))).limit(1);
    if (job?.quotation_id) {
      const [qt] = await db.select({ id: quotationsTable.id, discount: quotationsTable.discount, tax_rate: quotationsTable.tax_rate, status: quotationsTable.status })
        .from(quotationsTable).where(and(eq(quotationsTable.id, job.quotation_id), eq(quotationsTable.tenant_id, tenant.id))).limit(1);
      // The revision transaction revoked any previous approval before this sync.
      if (qt && ["draft", "sent", "viewed"].includes(qt.status ?? "draft")) {
        const [{ maxQOrder }] = await db
          .select({ maxQOrder: sql<number>`coalesce(max(sort_order), 0)` })
          .from(quoteLineItemsTable)
          .where(eq(quoteLineItemsTable.quotation_id, qt.id));

        await db.insert(quoteLineItemsTable).values({
          quotation_id: qt.id,
          sort_order:   maxQOrder + 1,
          description,
          part_number:  part_number ?? null,
          qty:          qtyNum.toString(),
          unit_price:   priceNum.toFixed(2),
          line_total:   total,
        });

        const lines = await db.select({ line_total: quoteLineItemsTable.line_total })
          .from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quotation_id, qt.id));
        const subtotal = lines.reduce((s, l) => s + parseFloat(l.line_total), 0);
        const discount = parseFloat(qt.discount ?? "0");
        const taxRate = parseFloat(qt.tax_rate ?? "5");
        const taxable = Math.max(0, subtotal - discount);
        const tax_amount = taxable * taxRate / 100;
        const qTotal = taxable + tax_amount;
        await db.update(quotationsTable).set({
          subtotal: subtotal.toFixed(2), tax_amount: tax_amount.toFixed(2), total: qTotal.toFixed(2), updated_at: new Date(),
        }).where(eq(quotationsTable.id, qt.id));
      }
    }

    return part;
    });
    const { syncDraftInvoicesForJob } = await import("./invoices.js");
    await syncDraftInvoicesForJob(req.params.id, tenant.id).catch(e => console.error("auto-sync invoice", e));

    return res.status(201).json({ part });
  } catch (err) {
    if (err instanceof QuotationRevisionError) return res.status(err.status).json({ error: err.message });
    console.error("POST /jobs/:id/parts", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ─── DELETE /jobs/:id/parts/:partId ────────────────────────────────────── */

router.patch("/:id/parts/:partId", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    // Read as unknown so we can enforce types ourselves — the declared type is
    // only a TypeScript hint and does not stop JSON sending numbers, null, etc.
    const rawBody = req.body as Record<string, unknown>;
    const { unit_price, qty, description } = rawBody;

    // Strict numeric coercion: accepts a finite JSON number or a non-empty,
    // non-whitespace string whose entire value is a finite number. Rejects
    // empty strings, whitespace, junk suffixes ("2xyz"), null, booleans, etc.
    function strictParseNumber(val: unknown): number | null {
      if (typeof val === "number") return Number.isFinite(val) ? val : null;
      if (typeof val === "string") {
        const t = val.trim();
        if (t === "") return null;
        const n = Number(t);           // "2xyz" → NaN; "2" → 2
        return Number.isFinite(n) ? n : null;
      }
      return null;                     // null / boolean / array / object
    }

    let validatedQty: number | undefined;
    let validatedPrice: number | undefined;
    if (qty !== undefined) {
      const raw = strictParseNumber(qty);
      if (raw === null) return res.status(400).json({ error: "Invalid quantity" });
      // Validate the normalized (stored) value, not the raw float, so that
      // e.g. 99999.999 → toFixed(2) → "100000.00" is caught before any write.
      validatedQty = parseFloat(raw.toFixed(2));
      if (validatedQty <= 0 || validatedQty > 99_999) {
        return res.status(400).json({ error: "Invalid quantity" });
      }
    }
    if (unit_price !== undefined) {
      const raw = strictParseNumber(unit_price);
      if (raw === null) return res.status(400).json({ error: "Invalid unit price" });
      // Reject negative raw values before rounding so that sub-cent negatives
      // (e.g. -0.004 → "0.00") cannot slip through as zero.
      if (raw < 0) return res.status(400).json({ error: "Invalid unit price" });
      validatedPrice = parseFloat(raw.toFixed(2));
      if (validatedPrice > 99_999_999) {
        return res.status(400).json({ error: "Invalid unit price" });
      }
    }

    const patch: Record<string, unknown> = {};
    if (validatedPrice !== undefined) patch.unit_price = validatedPrice.toFixed(2);
    if (validatedQty   !== undefined) patch.qty        = validatedQty.toFixed(2);
    if (description !== undefined) patch.description = typeof description === "string" ? description : undefined;

    const updated = await withJobQuoteRevision(req.params.id!, tenant.id, (req as AuthRequest).user?.id, async (db) => {
    const [inspectionJob] = await db.select().from(jobsTable).where(and(eq(jobsTable.id, String(req.params.id)), eq(jobsTable.tenant_id, tenant.id)));
    if (inspectionJob) await requireManualInspection(db, inspectionJob);
    if (patch.unit_price !== undefined || patch.qty !== undefined) {
      const qVal = patch.qty !== undefined ? parseFloat(patch.qty as string) : undefined;
      const pVal = patch.unit_price !== undefined ? parseFloat(patch.unit_price as string) : undefined;

      const [existing] = await db.select().from(jobPartsTable).where(and(
        eq(jobPartsTable.id, req.params.partId!),
        eq(jobPartsTable.job_id, req.params.id!),
        eq(jobPartsTable.tenant_id, tenant.id),
      )).limit(1);
      if (!existing) throw new QuotationRevisionError("Part not found", 404);

      const finalQty   = qVal ?? parseFloat(existing.qty);
      const finalPrice = pVal ?? parseFloat(existing.unit_price);
      patch.line_total = (finalQty * finalPrice).toFixed(2);
    }

    const [updated] = await db.update(jobPartsTable)
      .set(patch)
      .where(and(
        eq(jobPartsTable.id, req.params.partId!),
        eq(jobPartsTable.job_id, req.params.id!),
        eq(jobPartsTable.tenant_id, tenant.id),
      ))
      .returning();

    if (updated && (patch.qty !== undefined || patch.unit_price !== undefined)) {
      const [job] = await db.select({ quotation_id: jobsTable.quotation_id })
        .from(jobsTable).where(and(eq(jobsTable.id, req.params.id!), eq(jobsTable.tenant_id, tenant.id))).limit(1);
      if (job?.quotation_id) {
        const [qt] = await db.select({ id: quotationsTable.id, discount: quotationsTable.discount, tax_rate: quotationsTable.tax_rate, status: quotationsTable.status })
          .from(quotationsTable).where(and(eq(quotationsTable.id, job.quotation_id), eq(quotationsTable.tenant_id, tenant.id))).limit(1);
        // The revision transaction revoked any previous approval before this sync.
        if (qt && ["draft", "sent", "viewed"].includes(qt.status ?? "draft")) {
          // Match the quote line for this job part. Description alone can be
          // ambiguous when duplicates exist, so align duplicates by position:
          // the Nth part with a given description maps to the Nth quote line
          // with that description (both are inserted in the same order).
          const candidates = await db.select().from(quoteLineItemsTable).where(and(
            eq(quoteLineItemsTable.quotation_id, qt.id),
            eq(quoteLineItemsTable.description, updated.description),
          )).orderBy(asc(quoteLineItemsTable.sort_order));
          let line = candidates[0];
          if (candidates.length > 1) {
            const sameDescParts = await db.select({ id: jobPartsTable.id }).from(jobPartsTable).where(and(
              eq(jobPartsTable.job_id, req.params.id!),
              eq(jobPartsTable.tenant_id, tenant.id),
              eq(jobPartsTable.description, updated.description),
            )).orderBy(asc(jobPartsTable.sort_order));
            const idx = sameDescParts.findIndex(p => p.id === updated.id);
            line = candidates[Math.min(Math.max(idx, 0), candidates.length - 1)];
          }
          if (line) {
            const newQty   = parseFloat(updated.qty);
            const newPrice = patch.unit_price !== undefined ? parseFloat(updated.unit_price) : parseFloat(line.unit_price);
            const lineDisc = parseFloat(line.discount ?? "0");
            const lineTotal = ((newQty * newPrice) - lineDisc).toFixed(2);
            await db.update(quoteLineItemsTable)
              .set({ qty: newQty.toString(), unit_price: newPrice.toFixed(2), line_total: lineTotal })
              .where(eq(quoteLineItemsTable.id, line.id));

            const lines = await db.select({ line_total: quoteLineItemsTable.line_total })
              .from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quotation_id, qt.id));
            const subtotal = lines.reduce((s, l) => s + parseFloat(l.line_total), 0);
            const discount = parseFloat(qt.discount ?? "0");
            const taxRate = parseFloat(qt.tax_rate ?? "5");
            const taxable = Math.max(0, subtotal - discount);
            const tax_amount = taxable * taxRate / 100;
            const qTotal = taxable + tax_amount;
            await db.update(quotationsTable).set({
              subtotal: subtotal.toFixed(2), tax_amount: tax_amount.toFixed(2), total: qTotal.toFixed(2), updated_at: new Date(),
            }).where(eq(quotationsTable.id, qt.id));
          }
        }
      }
    }

    if (!updated) throw new QuotationRevisionError("Part not found", 404);
    return updated;
    });
    const { syncDraftInvoicesForJob } = await import("./invoices.js");
    await syncDraftInvoicesForJob(req.params.id!, tenant.id).catch(e => console.error("auto-sync invoice", e));

    return res.json({ part: updated });
  } catch (err) {
    if (err instanceof QuotationRevisionError) return res.status(err.status).json({ error: err.message });
    console.error("PATCH /jobs/:id/parts/:partId", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/:id/parts/:partId", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    await withJobQuoteRevision(req.params.id, tenant.id, (req as AuthRequest).user?.id, async (db) => {
    const [inspectionJob] = await db.select().from(jobsTable).where(and(eq(jobsTable.id, String(req.params.id)), eq(jobsTable.tenant_id, tenant.id)));
    if (inspectionJob) await requireManualInspection(db, inspectionJob);
    const [removedPart] = await db
      .select({ description: jobPartsTable.description, part_number: jobPartsTable.part_number })
      .from(jobPartsTable)
      .where(and(
        eq(jobPartsTable.id, req.params.partId),
        eq(jobPartsTable.job_id, req.params.id),
        eq(jobPartsTable.tenant_id, tenant.id),
      )).limit(1);

    if (!removedPart) throw new QuotationRevisionError("Part not found", 404);
    await db
      .delete(jobPartsTable)
      .where(and(
        eq(jobPartsTable.id, req.params.partId),
        eq(jobPartsTable.job_id, req.params.id),
        eq(jobPartsTable.tenant_id, tenant.id),
      ));

    if (removedPart) {
      const [job] = await db.select({ quotation_id: jobsTable.quotation_id })
        .from(jobsTable).where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.tenant_id, tenant.id))).limit(1);
      if (job?.quotation_id) {
        const [qt] = await db.select({ id: quotationsTable.id, discount: quotationsTable.discount, tax_rate: quotationsTable.tax_rate, status: quotationsTable.status })
          .from(quotationsTable).where(and(eq(quotationsTable.id, job.quotation_id), eq(quotationsTable.tenant_id, tenant.id))).limit(1);
        // The revision transaction revoked any previous approval before this sync.
        if (qt && ["draft", "sent", "viewed"].includes(qt.status ?? "draft")) {
          const matchConditions = [
            eq(quoteLineItemsTable.quotation_id, qt.id),
            eq(quoteLineItemsTable.description, removedPart.description),
          ];
          if (removedPart.part_number) {
            matchConditions.push(eq(quoteLineItemsTable.part_number, removedPart.part_number));
          }
          const matchingLines = await db.select({ id: quoteLineItemsTable.id })
            .from(quoteLineItemsTable)
            .where(and(...matchConditions))
            .orderBy(quoteLineItemsTable.sort_order)
            .limit(1);
          if (matchingLines.length > 0) {
            await db.delete(quoteLineItemsTable).where(eq(quoteLineItemsTable.id, matchingLines[0].id));

            const lines = await db.select({ line_total: quoteLineItemsTable.line_total })
              .from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quotation_id, qt.id));
            const subtotal = lines.reduce((s, l) => s + parseFloat(l.line_total), 0);
            const discount = parseFloat(qt.discount ?? "0");
            const taxRate = parseFloat(qt.tax_rate ?? "5");
            const taxable = Math.max(0, subtotal - discount);
            const tax_amount = taxable * taxRate / 100;
            const qTotal = taxable + tax_amount;
            await db.update(quotationsTable).set({
              subtotal: subtotal.toFixed(2), tax_amount: tax_amount.toFixed(2), total: qTotal.toFixed(2), updated_at: new Date(),
            }).where(eq(quotationsTable.id, qt.id));
          }
        }
      }
    }

    });
    const { syncDraftInvoicesForJob } = await import("./invoices.js");
    await syncDraftInvoicesForJob(req.params.id, tenant.id).catch(e => console.error("auto-sync invoice", e));

    return res.json({ ok: true });
  } catch (err) {
    if (err instanceof QuotationRevisionError) return res.status(err.status).json({ error: err.message });
    console.error("DELETE /jobs/:id/parts/:partId", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ─── POST /jobs/:id/photos ──────────────────────────────────────────────── */

router.post("/:id/photos", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const { url, caption, photo_type, uploaded_by } = req.body as Record<string, string>;
    if (!url) return res.status(400).json({ error: "url is required" });

    const [photo] = await db
      .insert(jobPhotosTable)
      .values({
        job_id:      req.params.id,
        tenant_id:   tenant.id,
        url,
        caption:     caption    ?? null,
        photo_type:  photo_type ?? "general",
        uploaded_by: uploaded_by ?? null,
      })
      .returning();

    const tenantId = (req as AuthRequest).user?.tenantId;
    if (tenantId) {
      objectStorageService.tryClaimObjectEntityAclPolicy(url, {
        owner: tenantId,
        visibility: "private",
      }).catch((err) => console.warn("POST /jobs/:id/photos: failed to set ACL for photo", url, err));
    }

    return res.status(201).json({ photo });
  } catch (err) {
    console.error("POST /jobs/:id/photos", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ─── DELETE /jobs/:id/photos/:photoId ──────────────────────────────────── */

router.delete("/:id/photos/:photoId", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    await db
      .delete(jobPhotosTable)
      .where(and(
        eq(jobPhotosTable.id, req.params.photoId),
        eq(jobPhotosTable.job_id, req.params.id),
        eq(jobPhotosTable.tenant_id, tenant.id),
      ));

    return res.json({ ok: true });
  } catch (err) {
    console.error("DELETE /jobs/:id/photos/:photoId", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ─── GET /jobs/technicians ──────────────────────────────────────────────── */

router.get("/meta/technicians", async (req, res) => {
  try {
    const slug   = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const technicians = await db
      .select({ id: usersTable.id, name: usersTable.name, email: usersTable.email, role: usersTable.role })
      .from(usersTable)
      .where(and(
        eq(usersTable.tenant_id, tenant.id),
        inArray(usersTable.role, ["technician", "admin", "owner"]),
      ))
      .orderBy(usersTable.name);

    return res.json({ data: technicians });
  } catch (err) {
    console.error("GET /jobs/meta/technicians", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
