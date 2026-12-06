import { Router } from "express";
import rateLimit from "express-rate-limit";
import { and, asc, eq } from "drizzle-orm";
import { db, jobNotesTable, jobPartsTable, vehiclesTable } from "@workspace/db";
import { DraftInspectionSummaryBody, SaveInspectionSummaryBody } from "@workspace/api-zod";
import { z } from "zod";
import type { AuthRequest } from "../middleware/requireTenant.js";
import { editableInspection, saveInspectionSummary } from "../services/inspectionSummary.js";
import { summarizeInspection } from "../services/reportSummary.js";
import { workshopCategoriesForTenant } from "../services/workshopCategories.js";

const router = Router();
const idSchema = z.string().uuid();
const path = "/jobs/:jobId/inspection-summary";
const aiLimit = rateLimit({ windowMs: 60_000, limit: 15, keyGenerator: (req: AuthRequest) => req.user?.id ?? "unauthenticated",
  standardHeaders: true, legacyHeaders: false, message: { error: "Too many AI requests. Wait a minute and retry." } });

router.put(path, async (req: AuthRequest, res): Promise<void> => {
  if (!req.user) { res.status(401).json({ error: "Sign in to continue" }); return; }
  const id = idSchema.parse(req.params.jobId);
  const { summary } = SaveInspectionSummaryBody.parse(req.body);
  if (!summary.trim()) { res.status(400).json({ error: "Write an inspection summary before saving." }); return; }
  await db.transaction(async tx => {
    const job = await editableInspection(tx, id, req.user!);
    await saveInspectionSummary(tx, job, summary.trim(), req.user!.id);
  });
  res.json({ summary: summary.trim() });
});

router.post(`${path}/ai`, aiLimit, async (req: AuthRequest, res): Promise<void> => {
  if (!req.user) { res.status(401).json({ error: "Sign in to continue" }); return; }
  const id = idSchema.parse(req.params.jobId);
  const input = DraftInspectionSummaryBody.parse(req.body);
  // Do not hold database locks or connections while waiting for the AI provider.
  const facts = await db.transaction(async tx => {
    const job = await editableInspection(tx, id, req.user!);
    const items = await tx.select({ description: jobPartsTable.description, qty: jobPartsTable.qty }).from(jobPartsTable)
      .where(and(eq(jobPartsTable.job_id, id), eq(jobPartsTable.tenant_id, req.user!.tenantId))).orderBy(asc(jobPartsTable.sort_order));
    const notes = await tx.select({ note: jobNotesTable.note }).from(jobNotesTable).where(and(
      eq(jobNotesTable.job_id, id), eq(jobNotesTable.tenant_id, req.user!.tenantId), eq(jobNotesTable.type, "technician"),
    ));
    const [vehicle] = job.vehicle_id ? await tx.select({ make: vehiclesTable.make, model: vehiclesTable.model, year: vehiclesTable.year }).from(vehiclesTable)
      .where(and(eq(vehiclesTable.id, job.vehicle_id), eq(vehiclesTable.tenant_id, req.user!.tenantId))) : [];
    return { items, notes: [...notes.map(n => n.note), ...(input.findings?.trim() ? [input.findings.trim()] : [])],
      vehicle: vehicle ? [vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(" ") : "" };
  });
  if (!facts.items.length && !facts.notes.length) { res.status(400).json({ error: "Record findings, services or parts before writing with AI." }); return; }
  try {
    const categories = await workshopCategoriesForTenant(req.user.tenantId);
    const summary = await summarizeInspection(facts.items, facts.vehicle, facts.notes, categories.map(c => c.label));
    // Discard a result if inspection was submitted, reassigned, or taken over during generation.
    await db.transaction(tx => editableInspection(tx, id, req.user!));
    res.json({ summary });
  } catch (error: any) {
    if (error.status) { res.status(error.status).json({ error: error.message }); return; }
    req.log.error({ err: error }, "Could not draft inspection summary");
    res.status(502).json({ error: "AI could not write the inspection summary. Try again or write it yourself." });
  }
});

export default router;
