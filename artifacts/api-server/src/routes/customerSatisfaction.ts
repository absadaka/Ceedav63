import { Router } from "express";
import { and, desc, eq, gte, inArray, lt } from "drizzle-orm";
import { db, jobNotesTable, jobsTable } from "@workspace/db";
import type { AuthRequest } from "../middleware/requireTenant.js";
import { satisfactionQuery, summarizeExperience } from "../lib/customerSatisfaction.js";

const router = Router();

router.get("/customer-satisfaction", async (req: AuthRequest, res): Promise<void> => {
  res.set("Cache-Control", "private, no-store");
  const actor = req.user;
  if (!actor) { res.status(401).json({ error: "Sign in to continue" }); return; }
  if (!["owner", "admin"].includes(actor.role)) {
    res.status(403).json({ error: "Only owners and admins can view customer satisfaction" }); return;
  }
  const query = satisfactionQuery.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "Use valid response dates (YYYY-MM-DD), start before end, and a positive page number" }); return;
  }
  const { from, to, page } = query.data;
  const until = to ? new Date(`${to}T00:00:00.000Z`) : undefined;
  if (until) until.setUTCDate(until.getUTCDate() + 1);
  try {
    const rows = await db.select({
      jobId: jobsTable.id, jobRef: jobsTable.ref, jobType: jobsTable.type,
      note: jobNotesTable.note, receivedAt: jobNotesTable.created_at,
    }).from(jobNotesTable).innerJoin(jobsTable, and(
      eq(jobsTable.id, jobNotesTable.job_id),
      eq(jobsTable.tenant_id, jobNotesTable.tenant_id),
    )).where(and(
      eq(jobNotesTable.tenant_id, actor.tenantId),
      eq(jobsTable.tenant_id, actor.tenantId),
      eq(jobNotesTable.type, "delivery_feedback"),
      eq(jobsTable.status, "delivered"),
      inArray(jobsTable.type, ["service_job", "express_job"]),
      from ? gte(jobNotesTable.created_at, new Date(`${from}T00:00:00.000Z`)) : undefined,
      until ? lt(jobNotesTable.created_at, until) : undefined,
    )).orderBy(desc(jobNotesTable.created_at), desc(jobNotesTable.id));
    res.json(summarizeExperience(rows, page));
  } catch (error) {
    req.log.error({ err: error }, "Could not load workshop customer satisfaction");
    res.status(500).json({ error: "Customer satisfaction could not be loaded. Please try again." });
  }
});

export default router;
