import { readFile } from "node:fs/promises";
import { pool } from "@workspace/db";
import { developmentConnectionConfig } from "../../../../lib/db/src/connectionConfig";

developmentConnectionConfig();
try {
  const migration = await readFile(new URL("../../../../lib/db/migrations/0014_pricing_content.sql", import.meta.url), "utf8");
  await pool.query(migration);
  console.log("Development pricing content table ready. Production was not modified.");
} finally {
  await pool.end();
}
