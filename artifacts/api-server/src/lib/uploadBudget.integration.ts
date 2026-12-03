import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import { developmentConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import { reserveUpload, consumeUpload, UploadLimitError, MAX_UPLOAD_BYTES } from "./uploadBudget.js";

// Real PostgreSQL, isolated temporary schema; never alter workshop records.
developmentConnectionConfig();
const schema = `upload_budget_${randomUUID().replaceAll("-", "")}`;
const realConnect = pool.connect.bind(pool);
const realQuery = pool.query.bind(pool);
const setup = await realConnect();
await setup.query(`CREATE SCHEMA ${schema}`);
setup.release();
// Test-only facade keeps every service query inside the disposable schema.
const testPool = pool as any;
testPool.connect = async () => {
  const client = await realConnect();
  await client.query(`SET search_path TO ${schema}`);
  const release = client.release.bind(client);
  return {
    query: client.query.bind(client),
    release: () => { void client.query("RESET search_path").finally(release); },
  };
};
testPool.query = async (text: string, params?: unknown[]) => {
  const client = await testPool.connect();
  try { return await client.query(text, params); } finally { client.release(); }
};
const reserve = (tenant = "fixture-tenant", user = "fixture-user", size = 3) =>
  reserveUpload(tenant, user, size, "image/png");
try {
  // Concurrent requests from independent connections cannot exceed either budget.
  await reserve();
  await pool.query(`UPDATE storage_upload_budgets SET
    minute_count=18,minute_start=date_trunc('minute',now()),day_count=18,day_bytes=54,month_bytes=54`);
  // Race over the last two slots without overflowing the small shared DB pool.
  const requests = await Promise.allSettled(Array.from({ length: 5 }, () => reserve()));
  assert.equal(requests.filter(r => r.status === "fulfilled").length, 2);
  assert.equal(requests.filter(r => r.status === "rejected" && r.reason instanceof UploadLimitError).length, 3,
    JSON.stringify(requests.filter(r => r.status === "rejected").map(r => String((r as PromiseRejectedResult).reason))));
  const counters = await pool.query("SELECT * FROM storage_upload_budgets ORDER BY principal");
  assert.equal(counters.rows.length, 2);
  for (const row of counters.rows) {
    assert.equal(row.minute_count, 20);
    assert.equal(Number(row.day_bytes), 60); // failures rolled back both counters
  }
  const first = requests.find(r => r.status === "fulfilled") as PromiseFulfilledResult<Awaited<ReturnType<typeof reserve>>>;
  const consumed = await Promise.all(Array.from({ length: 10 }, () => consumeUpload(first.value.token)));
  assert.equal(consumed.filter(Boolean).length, 1);
  assert.equal(consumed.find(Boolean)?.size, 3);
  assert.equal(await consumeUpload("invalid"), undefined);
  const expired = await reserve("expiry-tenant", "expiry-user");
  await pool.query("UPDATE storage_upload_permits SET expires_at=now()-interval '1 second'");
  assert.equal(await consumeUpload(expired.token), undefined);

  await pool.query("UPDATE storage_upload_budgets SET minute_start=now()-interval '2 minutes'");
  await pool.query("UPDATE storage_upload_budgets SET minute_count=60,minute_start=date_trunc('minute',now()) WHERE principal='tenant:fixture-tenant'");
  await assert.rejects(() => reserve("fixture-tenant", "another-user"), UploadLimitError);
  assert.equal((await pool.query("SELECT * FROM storage_upload_budgets WHERE principal='user:another-user'")).rowCount, 0);

  await reserve("volume-tenant", "volume-user");
  const setBudget = (field: string, value: number, principal = "user:volume-user") =>
    pool.query(`UPDATE storage_upload_budgets SET ${field}=$1 WHERE principal=$2`, [value, principal]);
  await setBudget("day_bytes", 200 * 1024 * 1024 - 2);
  await assert.rejects(() => reserve("volume-tenant", "volume-user"), UploadLimitError);
  await setBudget("day_bytes", 0);
  await setBudget("day_count", 200);
  await assert.rejects(() => reserve("volume-tenant", "volume-user"), UploadLimitError);
  await setBudget("day_count", 1);
  await setBudget("month_bytes", 2048 * 1024 * 1024 - 2);
  await assert.rejects(() => reserve("volume-tenant", "volume-user"), UploadLimitError);
  await setBudget("month_bytes", 0);
  await setBudget("day_bytes", 1024 * 1024 * 1024 - 2, "tenant:volume-tenant");
  await assert.rejects(() => reserve("volume-tenant", "new-volume-user"), UploadLimitError);
  await setBudget("day_bytes", 0, "tenant:volume-tenant");
  await setBudget("month_bytes", 10240 * 1024 * 1024 - 2, "tenant:volume-tenant");
  await assert.rejects(() => reserve("volume-tenant", "new-volume-user"), UploadLimitError);
  // Rolling counters reset; the maximum-size reservation still works.
  await pool.query(`UPDATE storage_upload_budgets SET
    minute_start=now()-interval '2 minutes',day_start=current_date-1,
    month_start=(current_date-interval '2 months')::date`);
  await reserve("volume-tenant", "volume-user", MAX_UPLOAD_BYTES);
  assert.equal((await pool.query("SELECT count(*)::int AS count FROM storage_upload_permits WHERE expires_at<now()")).rows[0].count, 0);
  console.info("PASS shared concurrent quotas, rollback, single-use replay protection, expiry, daily/monthly byte budgets, period reset and stale-permit cleanup");
} finally {
  testPool.connect = realConnect;
  testPool.query = realQuery;
  await pool.query(`DROP SCHEMA ${schema} CASCADE`);
  await pool.end();
}
