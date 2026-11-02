/** Build the one-time article seed migration from the existing authored Markdown. */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { importDocument, compile } from "./content";
const source=fileURLToPath(new URL("../../../../web-app/content/blog/auto-repair-shop-workflow.md",import.meta.url));
const draft=await importDocument("auto-repair-shop-workflow.md",readFileSync(source));
writeFileSync(fileURLToPath(new URL("./initialArticle.json",import.meta.url)),JSON.stringify(draft,null,2)+"\n");
const quote=(value:unknown)=>"'"+JSON.stringify(value).replace(/'/g,"''")+"'::jsonb";
writeFileSync(fileURLToPath(new URL("../../../../../lib/db/migrations/0012_blog_initial_article.sql",import.meta.url)),
  `-- One-time import; shares the runtime marker so deleted articles are not resurrected.\nWITH first_seed AS (INSERT INTO blog_bootstrap(name) VALUES ('initial-article') ON CONFLICT DO NOTHING RETURNING name)\nINSERT INTO blog_posts (slug,draft,published,revision,published_revision,created_by,updated_by)\nSELECT 'auto-repair-shop-workflow',${quote(draft)},${quote(compile(draft))},1,1,'migration','migration' FROM first_seed\nON CONFLICT (slug) DO NOTHING;\n`);
