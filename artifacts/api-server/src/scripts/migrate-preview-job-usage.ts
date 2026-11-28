import { readFile } from "node:fs/promises";
import { pool } from "@workspace/db";
import { developmentConnectionConfig } from "../../../../lib/db/src/connectionConfig";
developmentConnectionConfig();
try {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(await readFile(new URL("../../../../lib/db/migrations/0016_job_usage_calendar_month.sql", import.meta.url), "utf8"));
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  console.log("Development job usage table ready. Production unchanged.");
} finally {
  await pool.end();
}
