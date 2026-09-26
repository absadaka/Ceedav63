import { pgTable, text, timestamp, uuid, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const demoRequestsTable = pgTable("demo_requests", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  phone: text("phone").notNull(),
  workshop: text("workshop").notNull(),
  team_size: text("team_size"),
  notes: text("notes"),
  preferred_at: timestamp("preferred_at", { withTimezone: true }).notNull(),
  status: text("status").notNull().default("requested"),
  apollo_contact_id: text("apollo_contact_id"),
  apollo_stage_id: text("apollo_stage_id"),
  apollo_sync_error: text("apollo_sync_error"),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("demo_requests_email_idx").on(t.email), index("demo_requests_created_idx").on(t.created_at)]);

export const insertDemoRequestSchema = createInsertSchema(demoRequestsTable).omit({
  id: true, created_at: true, updated_at: true,
});
export type InsertDemoRequest = z.infer<typeof insertDemoRequestSchema>;
export type DemoRequest = typeof demoRequestsTable.$inferSelect;