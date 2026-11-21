import { db, tenantsTable, jobsTable } from "@workspace/db";
import { and, eq, gte, lt, sql } from "drizzle-orm";
import type { SeqTx } from "./seqInsert";

export class JobLimitError extends Error {
  readonly status = 402;
  readonly code = "job_limit_reached";
  constructor(readonly usage: JobUsage) {
    super("You have reached Starter's 30 jobs this month. Upgrade to Professional to create unlimited jobs. Existing jobs remain accessible.");
  }
}
type Connection = typeof db | SeqTx;
export type JobUsage = {
  plan: string; limit: number | null; used: number; remaining: number | null;
  resets_at: string; timezone: string; can_create: boolean;
};

async function monthContext(conn: Connection, tenantId: string) {
  const [tenant] = await conn.select({ plan: tenantsTable.plan, timezone: tenantsTable.timezone })
    .from(tenantsTable).where(eq(tenantsTable.id, tenantId)).limit(1);
  if (!tenant) throw new Error("Workshop not found.");
  const result = await conn.execute(sql`SELECT
    date_trunc('month', now() AT TIME ZONE ${tenant.timezone}) AT TIME ZONE ${tenant.timezone} AS starts,
    (date_trunc('month', now() AT TIME ZONE ${tenant.timezone}) + interval '1 month') AT TIME ZONE ${tenant.timezone} AS ends`);
  const row = result.rows[0] as { starts: Date | string; ends: Date | string };
  return { ...tenant, start: new Date(row.starts), end: new Date(row.ends) };
}

async function currentCount(conn: Connection, tenantId: string, start: Date, end: Date) {
  const [row] = await conn.select({ count: sql<number>`count(*)::int` }).from(jobsTable)
    .where(and(eq(jobsTable.tenant_id, tenantId), gte(jobsTable.created_at, start), lt(jobsTable.created_at, end)));
  return Number(row.count);
}

function usage(plan: string, used: number, end: Date, timezone: string): JobUsage {
  const limit = plan === "starter" ? 30 : null;
  return { plan, limit, used, remaining: limit === null ? null : Math.max(0, limit - used), resets_at: end.toISOString(), timezone, can_create: limit === null || used < limit };
}

export async function getJobUsage(tenantId: string): Promise<JobUsage> {
  const ctx = await monthContext(db, tenantId);
  const current = await currentCount(db, tenantId, ctx.start, ctx.end);
  const result = await db.execute(sql`SELECT jobs_created FROM monthly_job_usage WHERE tenant_id=${tenantId} AND month_start=${ctx.start}`);
  return usage(ctx.plan, Math.max(current, Number(result.rows[0]?.jobs_created ?? 0)), ctx.end, ctx.timezone);
}

/** Call inside the same transaction as the job INSERT. Rollback refunds failed creation;
 * successful creation stays counted even if that job is deleted later. */
export async function reserveJobAllowance(tx: SeqTx, tenantId: string): Promise<void> {
  const ctx = await monthContext(tx, tenantId);
  const current = await currentCount(tx, tenantId, ctx.start, ctx.end);
  await tx.execute(sql`INSERT INTO monthly_job_usage (tenant_id,month_start,jobs_created)
    VALUES (${tenantId},${ctx.start},${current}) ON CONFLICT DO NOTHING`);
  const rows = await tx.execute(sql`SELECT jobs_created FROM monthly_job_usage
    WHERE tenant_id=${tenantId} AND month_start=${ctx.start} FOR UPDATE`);
  const used = Math.max(current, Number(rows.rows[0].jobs_created));
  const state = usage(ctx.plan, used, ctx.end, ctx.timezone);
  if (!state.can_create) throw new JobLimitError(state);
  await tx.execute(sql`UPDATE monthly_job_usage SET jobs_created=${used + 1}
    WHERE tenant_id=${tenantId} AND month_start=${ctx.start}`);
}

export function respondJobLimit(error: unknown, res: any): boolean {
  if (!(error instanceof JobLimitError)) return false;
  res.status(error.status).json({ error: error.message, code: error.code, usage: error.usage });
  return true;
}
