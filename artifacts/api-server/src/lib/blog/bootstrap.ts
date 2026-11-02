import { db, blogPostsTable } from "@workspace/db";
import { sql } from "drizzle-orm";
import { compile, draftSchema } from "./content";
import initialArticle from "./initialArticle.json";

let pending:Promise<void>|undefined;
/** Additive, transactional bootstrap for this feature only, once per database.
 * The marker prevents deleted articles from reappearing after a restart.
 * No legacy migrations, tenant records or existing posts are rewritten. */
export function ensureBlogReady() {
  if(!pending) pending=db.transaction(async tx=>{
    await tx.execute(sql`SELECT pg_advisory_xact_lock(726105224)`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS blog_posts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text NOT NULL UNIQUE,
      draft jsonb NOT NULL, published jsonb, revision integer NOT NULL DEFAULT 1,
      published_revision integer, created_by text NOT NULL, updated_by text NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS blog_bootstrap (name text PRIMARY KEY)`);
    const marker=await tx.execute(sql`INSERT INTO blog_bootstrap(name) VALUES ('initial-article') ON CONFLICT DO NOTHING RETURNING name`);
    if(marker.rows.length){
      const draft=draftSchema.parse(initialArticle);
      await tx.insert(blogPostsTable).values({slug:draft.slug,draft,published:compile(draft),revision:1,publishedRevision:1,createdBy:"migration",updatedBy:"migration"}).onConflictDoNothing();
    }
  }).catch(error=>{pending=undefined;throw error;});
  return pending;
}
