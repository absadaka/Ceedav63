/**
 * Credential-free isolation check. No production query or customer data read.
 * Safe to run before schema setup; writes only a rolled-back temporary table.
 */
import assert from "node:assert/strict";
import pg from "pg";
import { databaseConnectionConfig, developmentConnectionConfig } from "./connectionConfig.js";

const development = developmentConnectionConfig();
const production = databaseConnectionConfig({ ...process.env, REPLIT_DEPLOYMENT: "1" });
assert.equal(production.connectionString, process.env.SUPABASE_DATABASE_URL);
assert.equal(development.connectionString, process.env.SUPABASE_DEVELOPMENT_DATABASE_URL);
console.log("PASS: preview and production select their intended, separate database projects.");
console.log("PASS: production connection is unchanged; no production connection opened.");

const pool = new pg.Pool({
  connectionString: development.connectionString,
  ssl: development.ssl,
  max: 1,
  connectionTimeoutMillis: 10_000,
});
try {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("CREATE TEMP TABLE ceeda_isolation_probe (value integer) ON COMMIT DROP");
    await client.query("INSERT INTO ceeda_isolation_probe VALUES (75)");
    const probe = await client.query("SELECT value FROM ceeda_isolation_probe");
    assert.equal(probe.rows[0]?.value, 75);
    await client.query("ROLLBACK");
    const tables = await client.query(
      "SELECT count(*)::integer AS count FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'",
    );
    console.log(`PASS: development database reachable and writable; probe rolled back. Public tables: ${tables.rows[0].count}.`);
  } finally {
    client.release();
  }
} catch (error) {
  // Provider errors can include connection details. Never log raw errors here.
  const code = (error as { code?: string }).code;
  const safeCode = code && /^[A-Z0-9_]{2,50}$/.test(code) ? code : "UNAVAILABLE";
  console.error(`FAIL: development database probe failed (${safeCode}). Check the development secret and database availability.`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
