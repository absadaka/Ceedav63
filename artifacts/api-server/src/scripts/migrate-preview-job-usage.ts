import { readFile } from "node:fs/promises";
import { pool } from "@workspace/db";
import { developmentConnectionConfig } from "../../../../lib/db/src/connectionConfig";
developmentConnectionConfig();
try {
  await pool.query(await readFile(new URL("../../../../lib/db/migrations/0015_monthly_job_usage.sql", import.meta.url), "utf8"));
  console.log("Development job usage table ready. Production unchanged.");
} finally {
  await pool.end();
}
