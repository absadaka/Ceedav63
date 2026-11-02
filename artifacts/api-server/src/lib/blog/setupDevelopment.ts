/** Applies only the new additive blog migrations to the isolated testing database. */
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { databaseConnectionConfig } from "../../../../../lib/db/src/connectionConfig";
if(databaseConnectionConfig().environment !== "development") throw new Error("Development database required");
for(const name of ["0011_blog_posts","0012_blog_initial_article"]) {
  const text=readFileSync(fileURLToPath(new URL(`../../../../../lib/db/migrations/${name}.sql`,import.meta.url)),"utf8");
  await db.execute(sql.raw(text));
}
console.log("Blog schema and initial article are ready in development.");
process.exit(0);
