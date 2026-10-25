/**
 * CEEDA — Migration runner
 *
 * Applies all pending SQL migrations from lib/db/migrations/ to the database.
 *
 * Usage:
 *   pnpm --filter @workspace/db run migrate
 * Uses the same environment selection as the API. Preview never targets live.
 */

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import path from "path";
import { fileURLToPath } from "url";
import { databaseConnectionConfig } from "./connectionConfig.js";

const { Pool } = pg;

const connection = databaseConnectionConfig();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsFolder = path.join(__dirname, "../migrations");

const pool = new Pool({
  connectionString: connection.connectionString,
  ssl: connection.ssl,
  max: 1,
  connectionTimeoutMillis: 10_000,
});
const db = drizzle(pool);

console.log(`Running CEEDA ${connection.environment} database migrations (${connection.source})…`);
console.log(`    Migrations folder: ${migrationsFolder}\n`);

try {
  await migrate(db, { migrationsFolder });
  console.log("✅  All migrations applied successfully!");
} catch {
  console.error(`Migration failed for ${connection.environment}. Check the schema and selected database configuration.`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
