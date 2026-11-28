import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pool } from "@workspace/db";
import { developmentConnectionConfig } from "../../../../lib/db/src/connectionConfig";

developmentConnectionConfig();
const client = await pool.connect();
const schema = `usage_migration_${randomUUID().replaceAll("-", "")}`;
try {
  await client.query("BEGIN");
  // Generated identifier contains only a static prefix and hexadecimal UUID.
  await client.query(`CREATE SCHEMA ${schema}`);
  await client.query(`SET LOCAL search_path TO ${schema}`);
  await client.query("CREATE TABLE tenants (id uuid PRIMARY KEY, timezone text NOT NULL)");
  const id = randomUUID();
  await client.query("INSERT INTO tenants VALUES ($1,$2)", [id, "Asia/Dubai"]);
  await client.query(`CREATE TABLE monthly_job_usage (
    tenant_id uuid NOT NULL REFERENCES tenants(id), month_start timestamptz NOT NULL,
    jobs_created integer NOT NULL DEFAULT 0, PRIMARY KEY(tenant_id,month_start))`);
  await client.query("INSERT INTO monthly_job_usage VALUES ($1,$2,7),($1,$3,2)",
    [id, "2026-10-31T20:00:00Z", "2026-11-01T00:00:00Z"]);
  const source = await readFile(new URL("../../../../lib/db/migrations/0016_job_usage_calendar_month.sql", import.meta.url), "utf8");
  const migration = source.replace("table_schema='public'", `table_schema='${schema}'`);
  await client.query(migration);
  const rows = await client.query("SELECT month_start::text AS month, jobs_created FROM monthly_job_usage");
  assert.deepEqual(rows.rows, [{ month: "2026-11-01", jobs_created: 9 }]);
  // Reapplying is safe; the missing-table path also produces DATE with a PK.
  await client.query(migration);
  await client.query("DROP TABLE monthly_job_usage");
  await client.query(migration);
  const columns = await client.query("SELECT data_type FROM information_schema.columns WHERE table_schema=$1 AND table_name='monthly_job_usage' AND column_name='month_start'", [schema]);
  assert.equal(columns.rows[0].data_type, "date");
  const constraints = await client.query("SELECT count(*)::int AS total FROM information_schema.table_constraints WHERE table_schema=$1 AND table_name='monthly_job_usage' AND constraint_type='PRIMARY KEY'", [schema]);
  assert.equal(constraints.rows[0].total, 1);
  console.log("PASS migration preserves timezone month/counts, merges duplicate months, is repeatable, and creates a missing table with DATE and primary key.");
} finally {
  await client.query("ROLLBACK");
  client.release(); await pool.end();
}
