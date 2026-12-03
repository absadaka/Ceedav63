import { createHash, randomBytes, randomUUID } from "node:crypto";
import { pool } from "@workspace/db";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const UPLOAD_TTL_SECONDS = 300;
const MiB = 1024 * 1024;
export class UploadLimitError extends Error {}

// One bounded counter row per principal, not an ever-growing request log.
// Shared PostgreSQL state survives restarts and serializes all API instances.
export const uploadBudgetDDL = `
  CREATE TABLE IF NOT EXISTS storage_upload_budgets (
    principal text PRIMARY KEY,
    minute_start timestamptz NOT NULL, minute_count integer NOT NULL,
    day_start date NOT NULL, day_count integer NOT NULL, day_bytes bigint NOT NULL,
    month_start date NOT NULL, month_bytes bigint NOT NULL
  );
  CREATE TABLE IF NOT EXISTS storage_upload_permits (
    token_hash text PRIMARY KEY, object_path text NOT NULL,
    size integer NOT NULL CHECK (size > 0 AND size <= 10485760),
    content_type text NOT NULL, expires_at timestamptz NOT NULL
  );
  CREATE INDEX IF NOT EXISTS storage_upload_permits_expiry ON storage_upload_permits(expires_at);
`;
let ready: Promise<void> | undefined;
export function ensureUploadBudget() {
  if (!ready) ready = (async () => {
    const tx = await pool.connect();
    try {
      await tx.query("BEGIN");
      await tx.query("SELECT pg_advisory_xact_lock(738491602)");
      await tx.query(uploadBudgetDDL);
      await tx.query("COMMIT");
    } catch (error) {
      await tx.query("ROLLBACK");
      throw error;
    } finally { tx.release(); }
  })().catch(error => { ready = undefined; throw error; });
  return ready;
}
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export async function reserveUpload(tenantId: string, userId: string, size: number, contentType: string) {
  await ensureUploadBudget();
  const tx = await pool.connect();
  try {
    await tx.query("BEGIN");
    // Always tenant then user: members share the tenant lock; no process-local limits.
    for (const scope of [
      { key: `tenant:${tenantId}`, minute: 60, daily: 1000, dayBytes: 1024 * MiB, monthBytes: 10240 * MiB },
      { key: `user:${userId}`, minute: 20, daily: 200, dayBytes: 200 * MiB, monthBytes: 2048 * MiB },
    ]) {
      const result = await tx.query(`
        INSERT INTO storage_upload_budgets
          (principal,minute_start,minute_count,day_start,day_count,day_bytes,month_start,month_bytes)
        VALUES ($1,date_trunc('minute',now()),1,(now() AT TIME ZONE 'UTC')::date,1,$2,
          date_trunc('month',now() AT TIME ZONE 'UTC')::date,$2)
        ON CONFLICT (principal) DO UPDATE SET
          minute_start=EXCLUDED.minute_start,
          minute_count=CASE WHEN storage_upload_budgets.minute_start=EXCLUDED.minute_start
            THEN storage_upload_budgets.minute_count+1 ELSE 1 END,
          day_start=EXCLUDED.day_start,
          day_count=CASE WHEN storage_upload_budgets.day_start=EXCLUDED.day_start
            THEN storage_upload_budgets.day_count+1 ELSE 1 END,
          day_bytes=CASE WHEN storage_upload_budgets.day_start=EXCLUDED.day_start
            THEN storage_upload_budgets.day_bytes+$2 ELSE $2 END,
          month_start=EXCLUDED.month_start,
          month_bytes=CASE WHEN storage_upload_budgets.month_start=EXCLUDED.month_start
            THEN storage_upload_budgets.month_bytes+$2 ELSE $2 END
        RETURNING minute_count,day_count,day_bytes,month_bytes`, [scope.key, size]);
      const row = result.rows[0];
      if (row.minute_count > scope.minute || row.day_count > scope.daily ||
          Number(row.day_bytes) > scope.dayBytes || Number(row.month_bytes) > scope.monthBytes) {
        throw new UploadLimitError("Upload allowance reached. Please try again later.");
      }
    }
    const token = randomBytes(32).toString("hex");
    const objectPath = `/objects/uploads/${randomUUID()}`;
    // Unused and failed permits still consume allowance, so unclaimed storage counts too.
    await tx.query("DELETE FROM storage_upload_permits WHERE expires_at < now()");
    await tx.query(`INSERT INTO storage_upload_permits VALUES ($1,$2,$3,$4,now()+interval '5 minutes')`,
      [hash(token), objectPath, size, contentType]);
    await tx.query("COMMIT");
    return { token, objectPath };
  } catch (error) {
    await tx.query("ROLLBACK");
    throw error;
  } finally { tx.release(); }
}

export async function consumeUpload(token: string): Promise<{
  object_path: string; size: number; content_type: string;
} | undefined> {
  if (!/^[a-f0-9]{64}$/.test(token)) return undefined;
  await ensureUploadBudget();
  // Atomic DELETE makes each permit single-use, including concurrent PUTs.
  const result = await pool.query(`DELETE FROM storage_upload_permits
    WHERE token_hash=$1 AND expires_at>now() RETURNING object_path,size,content_type`, [hash(token)]);
  return result.rows[0];
}
