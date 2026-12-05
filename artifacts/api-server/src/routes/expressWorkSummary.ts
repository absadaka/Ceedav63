import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { and, asc, eq, sql } from "drizzle-orm";
import { db, jobsTable, jobNotesTable, jobPartsTable, vehiclesTable } from "@workspace/db";
import type { AuthRequest } from "../middleware/requireTenant.js";
import { summarizeExpressWork } from "../services/reportSummary.js";
import { workshopCategoriesForTenant } from "../services/workshopCategories.js";

/** Express work summary: one editable, customer-facing note used on the invoice. */
const router = Router({ mergeParams: true });
// Locked once invoiced: the invoice keeps the summary it was created with.
const EDITABLE = ["waiting", "on_hold", "completed"];
const aiLimit = rateLimit({ windowMs: 60_000, limit: 15, keyGenerator: (req: AuthRequest) => req.user?.id ?? "unauthenticated",
  standardHeaders: true, legacyHeaders: false, message: { error: "Too many AI requests. Wait a minute and retry." } });

router.use((req: AuthRequest, res, next) => {
  if (!req.user) return res.status(401).json({ error: "Sign in to continue" });
  if (!/^[0-9a-f-]{36}$/i.test(String(req.params.id))) return res.status(400).json({ error: "Invalid job" });
  return next();
});

async function expressJob(req: AuthRequest) {
  const [job] = await db.select({ id: jobsTable.id, type: jobsTable.type, status: jobsTable.status, vehicle_id: jobsTable.vehicle_id })
    .from(jobsTable).where(and(eq(jobsTable.id, String(req.params.id)), eq(jobsTable.tenant_id, req.user!.tenantId))).limit(1);
  return job?.type === "express_job" ? job : null;
}

router.put("/", async (req: AuthRequest, res) => {
  const parsed = z.object({ summary: z.string().trim().min(1, "Write the work summary.").max(2000) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid summary" });
  try {
    const job = await expressJob(req);
    if (!job) return res.status(404).json({ error: "Express job not found" });
    if (!EDITABLE.includes(job.status)) return res.status(409).json({ error: "This job can no longer be edited." });
    const tenantId = req.user!.tenantId, now = new Date();
    const note = await db.transaction(async tx => {
      await tx.execute(sql`SELECT id FROM jobs WHERE id=${job.id} FOR UPDATE`);
      const { rows: [invoiced] } = await tx.execute(sql`SELECT 1 FROM invoices WHERE job_id=${job.id} AND tenant_id=${tenantId} LIMIT 1`);
      if (invoiced) throw Object.assign(new Error("The invoice has already been created; the summary is locked."), { status: 409 });
      const where = and(eq(jobNotesTable.job_id, job.id), eq(jobNotesTable.tenant_id, tenantId), eq(jobNotesTable.type, "work_summary"));
      const [existing] = await tx.select({ id: jobNotesTable.id }).from(jobNotesTable).where(where).limit(1);
      const [row] = existing
        ? await tx.update(jobNotesTable).set({ note: parsed.data.summary, created_by: req.user!.id, created_at: now }).where(eq(jobNotesTable.id, existing.id)).returning()
        : await tx.insert(jobNotesTable).values({ job_id: job.id, tenant_id: tenantId, type: "work_summary", note: parsed.data.summary, created_by: req.user!.id, created_at: now }).returning();
      return row;
    });
    return res.json({ summary: note.note, updated_at: note.created_at });
  } catch (error: any) {
    if (error?.status) return res.status(error.status).json({ error: error.message });
    req.log.error({ err: error }, "Could not save Express work summary");
    return res.status(500).json({ error: "Could not save the work summary. Please retry." });
  }
});

router.post("/ai", aiLimit, async (req: AuthRequest, res) => {
  try {
    const job = await expressJob(req);
    if (!job) return res.status(404).json({ error: "Express job not found" });
    const tenantId = req.user!.tenantId;
    const [items, notes, vehicle] = await Promise.all([
      db.select({ description: jobPartsTable.description, qty: jobPartsTable.qty }).from(jobPartsTable)
        .where(and(eq(jobPartsTable.job_id, job.id), eq(jobPartsTable.tenant_id, tenantId))).orderBy(asc(jobPartsTable.sort_order), asc(jobPartsTable.created_at)),
      db.select({ note: jobNotesTable.note }).from(jobNotesTable)
        .where(and(eq(jobNotesTable.job_id, job.id), eq(jobNotesTable.tenant_id, tenantId), eq(jobNotesTable.type, "technician"))),
      job.vehicle_id ? db.select({ make: vehiclesTable.make, model: vehiclesTable.model, year: vehiclesTable.year }).from(vehiclesTable)
        .where(and(eq(vehiclesTable.id, job.vehicle_id), eq(vehiclesTable.tenant_id, tenantId))).limit(1) : Promise.resolve([]),
    ]);
    const v = vehicle[0];
    const categories = await workshopCategoriesForTenant(tenantId);
    const summary = await summarizeExpressWork(items, v ? [v.year, v.make, v.model].filter(Boolean).join(" ") : "", notes.map(n => n.note), categories.map(category => category.label));
    return res.json({ summary });
  } catch (error: any) {
    if (error?.status) return res.status(error.status).json({ error: error.message });
    req.log.error({ err: error }, "Could not draft Express work summary");
    return res.status(502).json({ error: "AI could not write the summary. Try again or write it yourself." });
  }
});

export default router;
