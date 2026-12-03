import { db, tenantsTable, jobsTable, planCatalogTable } from "@workspace/db";
import { and, eq, gte, lt, sql } from "drizzle-orm";
import type { SeqTx } from "./seqInsert";
import { jobUsageMonth } from "./jobUsageMonth";
import { logger } from "./logger";

export class JobUsageUnavailable extends Error {
  constructor() { super("Monthly usage is temporarily unavailable. Please retry shortly. Billing and existing jobs remain available."); }
}

export class JobLimitError extends Error {
  readonly status = 402;
  readonly code = "job_limit_reached";
  constructor(readonly usage: JobUsage) {
    super(`You have reached your plan's ${usage.limit} jobs this month. Upgrade to an unlimited plan to create more jobs. Existing jobs remain accessible.`);
  }
}
type Connection = typeof db | SeqTx;
export type JobUsage = {
  plan: string; limit: number | null; used: number; remaining: number | null;
  resets_at: string; timezone: string; can_create: boolean;
  periodStart: string; periodEnd: string; trialEndsAt: string | null;
};

async function monthContext(conn: Connection, tenantId: string) {
  const [tenant] = await conn.select({
    plan: tenantsTable.plan, timezone: tenantsTable.timezone,
    status: tenantsTable.status, trialEndsAt: tenantsTable.trial_ends_at,
    subscriptionStatus: tenantsTable.stripe_subscription_status,
    // The plan catalog owns the allowance; null (or an unknown plan) means unlimited.
    limit: planCatalogTable.monthly_job_limit,
  })
    .from(tenantsTable).leftJoin(planCatalogTable, eq(planCatalogTable.plan_key, tenantsTable.plan))
    .where(eq(tenantsTable.id, tenantId)).limit(1);
  if (!tenant) throw new Error("Workshop not found.");
  const month = jobUsageMonth(tenant.timezone);
  const result = await conn.execute(sql`SELECT
    ${month}::date::timestamp AT TIME ZONE ${tenant.timezone} AS starts,
    (${month}::date + interval '1 month') AT TIME ZONE ${tenant.timezone} AS ends`);
  const row = result.rows[0] as { starts: Date | string; ends: Date | string };
  return { ...tenant, month, start: new Date(row.starts), end: new Date(row.ends) };
}

async function currentCount(conn: Connection, tenantId: string, start: Date, end: Date) {
  const [row] = await conn.select({ count: sql<number>`count(*)::int` }).from(jobsTable)
    .where(and(eq(jobsTable.tenant_id, tenantId), gte(jobsTable.created_at, start), lt(jobsTable.created_at, end)));
  return Number(row.count);
}

function usage(ctx: Awaited<ReturnType<typeof monthContext>>, used: number): JobUsage {
  const { plan, end, timezone, start, trialEndsAt } = ctx;
  const limit = ctx.limit ?? null;
  return { plan, limit, used, remaining: limit === null ? null : Math.max(0, limit - used), resets_at: end.toISOString(), timezone, can_create: limit === null || used < limit,
    periodStart: start.toISOString(), periodEnd: end.toISOString(), trialEndsAt: trialEndsAt?.toISOString() ?? null };
}

export async function getJobUsage(tenantId: string): Promise<JobUsage> {
  const ctx = await monthContext(db, tenantId);
  const current = await currentCount(db, tenantId, ctx.start, ctx.end);
  const result = await db.execute(sql`SELECT jobs_created FROM monthly_job_usage WHERE tenant_id=${tenantId} AND month_start=${ctx.month}::date`);
  return usage(ctx, Math.max(current, Number(result.rows[0]?.jobs_created ?? 0)));
}

/** Call inside the same transaction as the job INSERT. Rollback refunds failed creation;
 * successful creation stays counted even if that job is deleted later. */
export async function reserveJobAllowance(tx: SeqTx, tenantId: string): Promise<void> {
  const ctx = await monthContext(tx, tenantId);
  try {
    // A savepoint is essential: catching a PostgreSQL error without rolling it
    // back leaves the parent job-creation transaction aborted.
    await tx.transaction(async tracking => {
      const current = await currentCount(tracking, tenantId, ctx.start, ctx.end);
      const result = await tracking.execute(sql`INSERT INTO monthly_job_usage (tenant_id,month_start,jobs_created)
        VALUES (${tenantId},${ctx.month}::date,${current + 1})
        ON CONFLICT (tenant_id,month_start) DO UPDATE
        SET jobs_created=GREATEST(monthly_job_usage.jobs_created,${current}) + 1
        RETURNING jobs_created`);
      const before = Number(result.rows[0].jobs_created) - 1;
      const state = usage(ctx, before);
      if (!state.can_create) throw new JobLimitError(state);
    });
  } catch (error) {
    if (error instanceof JobLimitError) throw error;
    logger.error({ err: error, tenantId, month: ctx.month }, "Monthly job usage reservation failed");
    const trial = ctx.status === "trial" && !!ctx.trialEndsAt && ctx.trialEndsAt > new Date();
    const paid = ctx.subscriptionStatus === "active";
    if (ctx.limit == null || paid || trial) return;
    throw new JobUsageUnavailable();
  }
}

export function respondJobLimit(error: unknown, res: any): boolean {
  if (error instanceof JobUsageUnavailable) {
    res.status(503).json({ error: error.message, code: "job_usage_unavailable" });
    return true;
  }
  if (!(error instanceof JobLimitError)) return false;
  res.status(error.status).json({ error: error.message, code: error.code, usage: error.usage });
  return true;
}
