import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db, jobItemSubmissionsTable } from "@workspace/db";
import { QuotationRevisionError } from "../services/quotationRevision";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export function submissionKey(header: unknown): string | undefined {
  if (header === undefined) return undefined; // Legacy clients remain compatible.
  if (typeof header !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(header)) {
    throw new QuotationRevisionError("Invalid Idempotency-Key. Use 16–128 letters, numbers, hyphens or underscores.", 400);
  }
  return header;
}

/** A shared database lock, not an in-process promise, protects independent replicas. */
export async function withJobItemSubmission<T extends Record<string, unknown>>(
  tenantId: string, key: string | undefined, input: unknown, mutate: (tx: Tx) => Promise<T>,
): Promise<T> {
  return db.transaction(async tx => {
    if (!key) return mutate(tx);
    const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    // Acquire before the job lock; same key on another job must also conflict.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`job-item:${tenantId}:${key}`}, 0))`);
    const [previous] = await tx.select().from(jobItemSubmissionsTable).where(and(
      eq(jobItemSubmissionsTable.tenant_id, tenantId), eq(jobItemSubmissionsTable.key, key),
    ));
    if (previous) {
      if (previous.fingerprint !== fingerprint) {
        throw new QuotationRevisionError("This submission key was already used for different item details. Start a new addition.", 409);
      }
      return previous.response as T;
    }
    const response = await mutate(tx);
    await tx.insert(jobItemSubmissionsTable).values({
      tenant_id: tenantId, key, fingerprint, response,
    });
    return response;
  });
}
