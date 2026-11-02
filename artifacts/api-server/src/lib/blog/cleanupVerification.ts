import { db,usersTable,blogPostsTable } from "@workspace/db";
import { sql } from "drizzle-orm";
import { databaseConnectionConfig } from "../../../../../lib/db/src/connectionConfig";
import { compile,draftSchema } from "./content";
if(databaseConnectionConfig().environment!=="development")throw new Error("Development only");
// Only fictional fixtures created by the CMS verification, never workshop records.
await db.delete(blogPostsTable).where(sql`slug LIKE 'test-blog-%' AND draft->>'title' IN ('Browser CMS test','CMS verification')`);
await db.delete(usersTable).where(sql`email LIKE 'cms-test-%@example.invalid' AND name='Temporary CMS verifier'`);
// Normalize only the untouched, initial migration-owned preview article.
const originals=await db.select().from(blogPostsTable).where(sql`slug='auto-repair-shop-workflow' AND revision=1 AND created_by='migration'`);
for(const row of originals)await db.update(blogPostsTable).set({published:compile(draftSchema.parse(row.draft))}).where(sql`id=${row.id} AND revision=1`);
console.log("Removed temporary verification fixtures; preserved all workshop records.");
process.exit(0);
