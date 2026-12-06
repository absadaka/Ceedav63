import { pool } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { deleteUnconfirmedEvidence } from "./reportEvidence.js";
import { EVIDENCE_RESERVATION_WINDOW } from "./reportEvidencePolicy.js";

const BATCH_SIZE = 25;

/** Bounded, tenant-scoped pass; safe alongside confirmation and other workers. */
export async function cleanupTenantReportEvidence(tenantId:string) {
  const tx = await pool.connect();
  const result = { deleted:0, failed:0 };
  try {
    await tx.query("BEGIN");
    await tx.query("SELECT set_config('app.tenant_id',$1,true)",[tenantId]);
    const {rows:candidates} = await tx.query(`SELECT id FROM job_report_assets
      WHERE tenant_id=$1 AND confirmed=false AND created_at < now()-$2::interval
      ORDER BY created_at,id LIMIT $3`,[tenantId,EVIDENCE_RESERVATION_WINDOW,BATCH_SIZE]);
    await tx.query("COMMIT");
    for(const candidate of candidates) {
      try {
        await tx.query("BEGIN");
        await tx.query("SELECT set_config('app.tenant_id',$1,true)",[tenantId]);
        // Confirmation takes the same row lock. Recheck after acquiring it:
        // a candidate may have been confirmed since the initial scan.
        const {rows:[asset]} = await tx.query(`SELECT id,object_path FROM job_report_assets
          WHERE tenant_id=$1 AND id=$2 AND confirmed=false AND created_at < now()-$3::interval
          FOR UPDATE SKIP LOCKED`,[tenantId,candidate.id,EVIDENCE_RESERVATION_WINDOW]);
        if(asset) {
          // Storage first: if it fails, retain the row so a later pass retries.
          // If COMMIT fails after deletion, ignoreNotFound makes retry safe.
          await deleteUnconfirmedEvidence(asset.object_path);
          await tx.query("DELETE FROM job_report_assets WHERE tenant_id=$1 AND id=$2 AND confirmed=false",
            [tenantId,asset.id]);
        }
        await tx.query("COMMIT");
        if(asset) result.deleted++;
      } catch {
        await tx.query("ROLLBACK");
        result.failed++;
        logger.warn({tenantId,assetId:candidate.id},"Abandoned report photo cleanup failed; will retry");
      }
    }
    return result;
  } catch(error) {
    await tx.query("ROLLBACK");
    throw error;
  } finally { tx.release(); }
}

let running = false;
export async function runReportEvidenceCleanup() {
  // Deployment identity also selects the isolated production database. Never
  // let preview automation delete objects from a potentially shared bucket.
  if(process.env.REPLIT_DEPLOYMENT !== "1" || running) return;
  running = true;
  try {
    // Enumerate tenants instead of bypassing report row-level security.
    const {rows:tenants} = await pool.query("SELECT id FROM tenants ORDER BY id");
    let deleted=0,failed=0;
    for(const tenant of tenants) {
      try {
        const result = await cleanupTenantReportEvidence(tenant.id);
        deleted+=result.deleted; failed+=result.failed;
      } catch {
        failed++;
        logger.warn({tenantId:tenant.id},"Report photo cleanup unavailable; will retry");
      }
    }
    if(deleted || failed) logger.info({deleted,failed},"Abandoned report photo cleanup finished");
    if(failed) throw new Error("Some abandoned report photos could not be cleaned up");
  } finally { running=false; }
}

export function startReportEvidenceCleanupWorker() {
  if(process.env.REPLIT_DEPLOYMENT !== "1") return;
  const tick = () => void runReportEvidenceCleanup().catch(() =>
    logger.warn("Report photo cleanup interrupted; next pass will retry"));
  tick();
  setInterval(tick,60_000).unref();
}
