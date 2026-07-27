/**
 * Helpers for race-safe per-tenant sequence assignment.
 *
 * Two layers of protection:
 *  1. withTenantSeqLock() — takes a transaction-scoped Postgres advisory lock
 *     keyed on the tenant id, so concurrent "compute max(seq)+1 then insert"
 *     sequences for the same tenant run one at a time (works across
 *     autoscale instances, since the lock lives in the database).
 *  2. retryOnSeqConflict() — retries up to 3 times when the unique index on
 *     (tenant_id, seq) still reports a 23505 unique-constraint violation.
 */

import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

export type SeqTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export const SEQ_INSERT_MAX_ATTEMPTS = 3;

/** True when the error (or its cause) is a Postgres unique-constraint violation. */
export function isUniqueViolation(err: unknown): boolean {
  let e: any = err;
  for (let depth = 0; e && depth < 4; depth++) {
    if (e.code === "23505") return true;
    e = e.cause;
  }
  return false;
}

/**
 * Runs `fn(tx)` inside a transaction that first acquires a per-tenant
 * advisory lock, serializing seq assignment for that tenant.
 */
export async function withTenantSeqLock<T>(
  tenantId: string,
  fn: (tx: SeqTx) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${tenantId}))`);
    return fn(tx);
  });
}

/**
 * Runs `attempt(attemptNo)` up to `maxAttempts` times, retrying only on
 * unique-constraint violations. Any other error (or exhaustion) is thrown.
 */
export async function retryOnSeqConflict<T>(
  attempt: (attemptNo: number) => Promise<T>,
  maxAttempts = SEQ_INSERT_MAX_ATTEMPTS,
): Promise<T> {
  let lastErr: unknown;
  for (let i = 1; i <= maxAttempts; i++) {
    try {
      return await attempt(i);
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      lastErr = err;
    }
  }
  throw lastErr;
}
