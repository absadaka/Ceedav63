import { pgTable, uuid, text, jsonb, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
export const blogPostsTable = pgTable("blog_posts", {
  id: uuid("id").defaultRandom().primaryKey(),
  slug: text("slug").notNull().unique(),
  draft: jsonb("draft").notNull(),
  published: jsonb("published"),
  revision: integer("revision").notNull().default(1),
  publishedRevision: integer("published_revision"),
  createdBy: text("created_by").notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
export const insertBlogPostSchema = createInsertSchema(blogPostsTable);
export type BlogPost = typeof blogPostsTable.$inferSelect;
export const blogBootstrapTable = pgTable("blog_bootstrap", {
  name: text("name").primaryKey(),
});
