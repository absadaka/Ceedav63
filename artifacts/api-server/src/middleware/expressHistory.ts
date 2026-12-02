import type { Response, NextFunction } from "express";
import { pool } from "@workspace/db";
import type { AuthRequest } from "./requireTenant.js";

export const EXPRESS_HISTORY_ERROR = "Previous Express records are read-only history. Create an Express Job for new work.";
function canonicalUuid(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  // PostgreSQL accepts bare, braced and alternatively hyphenated UUID input.
  // Compare the UUID identity, not just its conventional text representation.
  const hex = value.replace(/[-{}\s]/g, "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) return undefined;
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

/**
 * One boundary before both the manager and technician routers. Retired records
 * keep their original stages and financial/report links; old clients cannot
 * modify them through nested endpoints or linked invoice/quotation endpoints.
 */
export async function expressHistoryReadOnly(req: AuthRequest, res: Response, next: NextFunction) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) { next(); return; }
  const tenantId = req.user?.tenantId ?? req.tenant?.id;
  if (!tenantId) { next(); return; }
  // Express matches literal routes case-insensitively and decodes parameters.
  // Match those same resource identities before deciding a request is safe.
  let segments: string[];
  try {
    segments = req.path.split("/").filter(Boolean).map(segment => decodeURIComponent(segment).toLowerCase());
  } catch {
    res.status(400).json({ error: "Invalid request path." });
    return;
  }
  const [area, id, action] = segments;
  type Relation = "job" | "invoice" | "quotation" | "report" | "booking";
  let relation: Relation | undefined;
  let target: unknown;
  if (area === "jobs" && canonicalUuid(id)) { relation = "job"; target = id; }
  if (area === "job-reports") {
    relation = id === "job" ? "job" : "report";
    target = id === "job" ? action : id;
  }
  if (["invoices", "quotations"].includes(area)) {
    if (id === "from-job" || id === "sync-from-job") { relation = "job"; target = action; }
    else if (canonicalUuid(id)) { relation = area === "invoices" ? "invoice" : "quotation"; target = id; }
    else if (req.body?.job_id) { relation = "job"; target = req.body.job_id; }
    else if (req.body?.quotation_id) { relation = "quotation"; target = req.body.quotation_id; }
  }
  if (area === "bookings" && canonicalUuid(id)) { relation = "booking"; target = id; }
  const targets: { relation: Relation; id: string }[] = [];
  const normalizedTarget = canonicalUuid(target);
  if (relation && normalizedTarget) targets.push({relation, id: normalizedTarget});
  // A new/current record must not be used to edit an archived quotation by
  // attaching it through a request body instead of addressing it in the URL.
  if (["jobs", "invoices", "quotations", "bookings"].includes(area)) {
    for (const [field, linkedRelation] of [["job_id","job"],["quotation_id","quotation"],["booking_id","booking"]] as const) {
      const value = canonicalUuid(req.body?.[field]);
      if (value && !targets.some(item => item.relation === linkedRelation && item.id === value)) {
        targets.push({relation: linkedRelation, id: value});
      }
    }
  }
  if (!targets.length) { next(); return; }
  // The relation fragments are static; all IDs and tenant scope are parameters.
  const predicates = {
    job: "(j.id=$2 OR EXISTS(SELECT 1 FROM jobs linked WHERE linked.tenant_id=j.tenant_id AND linked.id=$2 AND linked.quotation_id=j.quotation_id))",
    invoice: "EXISTS(SELECT 1 FROM invoices i WHERE i.tenant_id=j.tenant_id AND i.id=$2 AND (i.job_id=j.id OR i.quotation_id=j.quotation_id))",
    quotation: "j.quotation_id=$2",
    report: "EXISTS(SELECT 1 FROM job_reports r WHERE r.tenant_id=j.tenant_id AND r.id=$2 AND r.job_id=j.id)",
    booking: "j.booking_id=$2",
  };
  try {
    for (const item of targets) {
      const { rows } = await pool.query(
        `SELECT 1 FROM jobs j WHERE j.tenant_id=$1 AND j.type='quick_repair' AND ${predicates[item.relation]} LIMIT 1`,
        [tenantId, item.id],
      );
      if (rows.length) {
        res.status(409).json({ code: "express_history_read_only", error: EXPRESS_HISTORY_ERROR });
        return;
      }
    }
    next();
  } catch (error) { next(error); }
}
