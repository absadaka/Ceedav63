/**
 * The legacy migration history is incomplete for an empty database. Bootstrap
 * ONLY an empty development database from the current repository schema, then
 * baseline that history. Never read or dump the production database.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readMigrationFiles } from "drizzle-orm/migrator";
import pg from "pg";
import { developmentConnectionConfig } from "./connectionConfig.js";

const connection = developmentConnectionConfig();
const root = fileURLToPath(new URL("../", import.meta.url));
const pool = new pg.Pool({
  connectionString: connection.connectionString, ssl: connection.ssl,
  max: 1, connectionTimeoutMillis: 10_000,
});
try {
  // Export is local schema-to-SQL generation, not a database dump or a push.
  const sql = execFileSync("pnpm", ["exec", "drizzle-kit", "export", "--config", "./drizzle.config.ts"], {
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  });
  if (!sql.startsWith("CREATE TYPE") && !sql.startsWith("CREATE TABLE")) {
    throw new Error("Schema export did not produce SQL.");
  }
  const migrations = readMigrationFiles({ migrationsFolder: `${root}migrations` });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(742075)");
    const tables = await client.query(
      "SELECT count(*)::integer AS count FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'",
    );
    if (tables.rows[0].count !== 0) throw new Error("Development initialization requires an empty public schema.");
    await client.query('CREATE SCHEMA IF NOT EXISTS "drizzle"');
    await client.query('CREATE TABLE IF NOT EXISTS "drizzle"."__drizzle_migrations" (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)');
    const history = await client.query('SELECT count(*)::integer AS count FROM "drizzle"."__drizzle_migrations"');
    if (history.rows[0].count !== 0) throw new Error("Development initialization requires empty migration history.");
    await client.query(sql);
    for (const migration of migrations) {
      await client.query('INSERT INTO "drizzle"."__drizzle_migrations" (hash, created_at) VALUES ($1, $2)', [migration.hash, migration.folderMillis]);
    }
    await client.query("COMMIT");
    console.log("Development schema initialized and legacy history baselined. No production connection opened.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
} catch {
  console.error("Development initialization failed and database transaction rolled back. Check that the development database is empty and reachable.");
  process.exitCode = 1;
} finally {
  await pool.end();
}
