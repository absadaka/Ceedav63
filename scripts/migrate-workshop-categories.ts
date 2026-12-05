import { readFile } from "node:fs/promises";
import { pool } from "../lib/db/src/index.js";
import { databaseConnectionConfig } from "../lib/db/src/connectionConfig.js";

// The historical migration journal is incomplete; apply only this additive
// migration in development, never unrelated pending legacy migrations.
try {
  if (databaseConnectionConfig().environment !== "development") {
    throw new Error("This helper is development-only. Production migrations require separate authorization.");
  }
  const migration = await readFile(new URL("../lib/db/migrations/0019_workshop_categories.sql", import.meta.url), "utf8");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(migration);
    await client.query("COMMIT");
    console.info("Workshop category relationship is ready in development; existing tenant records were preserved.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
} finally { await pool.end(); }
