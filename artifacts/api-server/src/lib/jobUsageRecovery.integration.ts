import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import express from "express";
import request from "supertest";
import { eq, sql } from "drizzle-orm";
import { db, pool, tenantsTable, usersTable, sessionsTable, bookingsTable, jobsTable } from "@workspace/db";
import { developmentConnectionConfig } from "../../../../lib/db/src/connectionConfig";
import { checkInBooking } from "./bookingCheckIn";
import { getJobUsage, reserveJobAllowance, JobUsageUnavailable } from "./jobAllowance";
import { withTenantSeqLock } from "./seqInsert";
import { tenantMiddleware } from "../middleware/requireTenant";
import router from "../routes/index";

developmentConnectionConfig();
const tenantId = randomUUID(), slug = `usage-recovery-${tenantId}`;
try {
  await db.insert(tenantsTable).values({ id: tenantId, slug, name: "Usage recovery test", plan: "starter", timezone: "Asia/Dubai", status: "active" });
  const [owner] = await db.insert(usersTable).values({
    tenant_id: tenantId, role: "owner", name: "Usage test", email: `${randomUUID()}@example.invalid`,
  }).returning();
  const token = randomUUID();
  await db.insert(sessionsTable).values({
    user_id: owner.id, token_hash: createHash("sha256").update(token).digest("hex"),
    expires_at: new Date(Date.now() + 3600000),
  });
  const app = express(); app.use(express.json()); app.use("/api", tenantMiddleware, router);
  const usage = () => request(app).get(`/api/billing/usage?tenant=${slug}`).set("x-session-token", token);
  const empty = await usage().expect(200);
  assert.equal(empty.body.used, 0);
  assert.equal(empty.body.periodStart.slice(-1), "Z");
  assert.equal(empty.body.periodEnd, empty.body.resets_at);
  assert.equal(empty.body.trialEndsAt, null);
  if (process.env.RUN_USAGE_BROWSER === "1") {
    const fixture = { id: owner.id, name: owner.name, email: owner.email, role: owner.role,
      tenantId, tenantSlug: slug, sessionToken: token };
    const child = spawn("node", ["../../artifacts/web-app/tests/billing-usage-recovery.browser.test.mjs"], {
      stdio: "inherit", env: { ...process.env, USAGE_BROWSER_FIXTURE: JSON.stringify(fixture) },
    });
    const [code] = await once(child, "exit");
    assert.equal(code, 0, "Billing browser regression");
  }
  const [booking] = await db.insert(bookingsTable).values({
    tenant_id: tenantId, seq: 1, ref: "USAGE-RECOVERY", scheduled_at: new Date(), status: "confirmed",
  }).returning();
  // Atomic check-in and retry: a booking cannot consume the allowance twice.
  const result = await checkInBooking(tenantId, booking.id, owner);
  const retry = await checkInBooking(tenantId, booking.id, owner);
  assert.equal(result.booking.status, "checked_in");
  assert.equal(result.job.id, retry.job.id);
  assert.equal((await usage().expect(200)).body.used, 1);
  const count = await db.execute(sql`SELECT count(*)::int AS rows, sum(jobs_created)::int AS used
    FROM monthly_job_usage WHERE tenant_id=${tenantId}`);
  assert.deepEqual(count.rows[0], { rows: 1, used: 1 });
  // A later job failure must also roll back the reservation.
  await assert.rejects(withTenantSeqLock(tenantId, async tx => {
    await reserveJobAllowance(tx, tenantId);
    throw new Error("Deliberate fixture rollback");
  }), /Deliberate fixture rollback/);
  assert.equal((await getJobUsage(tenantId)).used, 1);

  // Inject a real PostgreSQL undefined_table error INSIDE the same savepoint
  // boundary used by tracking, without renaming/dropping any shared table.
  async function trackingOutage(plan: string, trial: boolean) {
    await db.update(tenantsTable).set({
      plan, status: trial ? "trial" : "active",
      trial_ends_at: trial ? new Date(Date.now() + 86400000) : null,
    }).where(eq(tenantsTable.id, tenantId));
    return withTenantSeqLock(tenantId, async tx => {
      const broken = new Proxy(tx, {
        get(target, key) {
          if (key === "transaction") return (fn: any) => target.transaction(async nested => {
            await nested.execute(sql`SELECT * FROM intentionally_missing_usage_fixture_relation`);
            return fn(nested);
          });
          const value = Reflect.get(target, key);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      await reserveJobAllowance(broken, tenantId);
      // Proves the outer transaction is NOT in PostgreSQL's aborted state.
      await tx.insert(jobsTable).values({
        tenant_id: tenantId, seq: trial ? 3 : 2, ref: trial ? "TRIAL-OUTAGE" : "PAID-OUTAGE", type: "service_job",
      });
    });
  }
  await assert.rejects(trackingOutage("starter", false), JobUsageUnavailable);
  await trackingOutage("professional", false);
  await trackingOutage("starter", true);
  assert.equal((await getJobUsage(tenantId)).used, 3, "retained jobs reconcile after tracking recovers");
  console.log("PASS new/existing billing usage, idempotent check-in, one month row, atomic rollback, paid/trial savepoint recovery, Starter fail-closed.");
} finally {
  await db.delete(tenantsTable).where(eq(tenantsTable.id, tenantId));
  await pool.end();
}
