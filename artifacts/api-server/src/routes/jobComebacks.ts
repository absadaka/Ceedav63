import { Router } from "express";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, jobsTable, jobNotesTable, jobStatusHistoryTable } from "@workspace/db";
import { CreateJobComebackBody } from "@workspace/api-zod";
import type { AuthRequest } from "../middleware/requireTenant.js";
import { retryOnSeqConflict, withTenantSeqLock } from "../lib/seqInsert.js";
import { JobTransitionBlocked, parseComebackLink, requireComeback } from "../lib/jobTransitionPolicy.js";
import { reserveJobAllowance, respondJobLimit } from "../lib/jobAllowance";

const router = Router();
router.post("/:id/comeback", async (req: AuthRequest, res) => {
  if (!req.user || !req.tenant) { res.status(401).json({ error: "Sign in required." }); return; }
  const parsed = CreateJobComebackBody.safeParse(req.body);
  if (!parsed.success || !parsed.data.reason.trim() || parsed.data.confirmed !== true) {
    res.status(400).json({ error: "Confirm reopening and enter a reason." }); return;
  }
  const actor = req.user, tenantId = req.tenant.id, reason = parsed.data.reason.trim();
  try {
    const job = await retryOnSeqConflict(() => withTenantSeqLock(tenantId, async tx => {
      const [original] = await tx.select().from(jobsTable)
        .where(and(eq(jobsTable.id, String(req.params.id)), eq(jobsTable.tenant_id, tenantId))).for("update");
      if (!original) throw new JobTransitionBlocked("Job not found.", "job_not_found", 404);
      requireComeback(actor.role, original.status);
      const links = await tx.select().from(jobNotesTable).where(and(
        eq(jobNotesTable.tenant_id, tenantId), eq(jobNotesTable.job_id, original.id), eq(jobNotesTable.type, "comeback_link")));
      const childIds = links.map(link => parseComebackLink(link.note))
        .filter(link => link?.direction === "child").map(link => link!.jobId);
      if (childIds.length) {
        const children = await tx.select({ status: jobsTable.status, ref: jobsTable.ref }).from(jobsTable)
          .where(and(eq(jobsTable.tenant_id, tenantId), inArray(jobsTable.id, childIds)));
        const active = children.find(child => !["delivered", "cancelled"].includes(child.status));
        if (active) throw new JobTransitionBlocked(`Comeback ${active.ref} is already open. Open that job instead.`, "comeback_exists");
      }
      const [{ seq }] = await tx.select({ seq: sql<number>`cast(coalesce(max(seq), 0) + 1 as int)` })
        .from(jobsTable).where(eq(jobsTable.tenant_id, tenantId));
      await reserveJobAllowance(tx, tenantId);
      const [created] = await tx.insert(jobsTable).values({
        tenant_id: tenantId, seq, ref: `JC-${new Date().getFullYear()}-${String(seq).padStart(4, "0")}`,
        type: "service_job", status: "new", priority: "normal",
        client_id: original.client_id, vehicle_id: original.vehicle_id, advisor_id: actor.id,
        customer_concern: reason, created_by: actor.id,
      }).returning();
      await tx.insert(jobNotesTable).values([
        { tenant_id: tenantId, job_id: original.id, type: "comeback_link", created_by: actor.id,
          note: JSON.stringify({ direction: "child", jobId: created.id, ref: created.ref, reason }) },
        { tenant_id: tenantId, job_id: created.id, type: "comeback_link", created_by: actor.id,
          note: JSON.stringify({ direction: "parent", jobId: original.id, ref: original.ref, reason }) },
      ]);
      await tx.insert(jobStatusHistoryTable).values([
        { tenant_id: tenantId, job_id: original.id, from_status: "delivered", to_status: "delivered",
          changed_by: actor.id, note: `Reopened as comeback ${created.ref}. Reason: ${reason}. Original job remains closed.` },
        { tenant_id: tenantId, job_id: created.id, to_status: "new", changed_by: actor.id,
          note: `Comeback for ${original.ref}. Reason: ${reason}` },
      ]);
      return created;
    }));
    res.status(201).json({ job });
  } catch (error) {
    if (respondJobLimit(error, res)) return;
    if (error instanceof JobTransitionBlocked) { res.status(error.status).json({ error: error.message, code: error.code }); return; }
    req.log.error({ err: error }, "Could not create comeback");
    res.status(500).json({ error: "Could not create comeback. Please retry." });
  }
});
export default router;
