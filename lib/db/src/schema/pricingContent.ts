import { pgTable, text, jsonb, timestamp } from "drizzle-orm/pg-core";

export const pricingContentTable = pgTable("pricing_content", {
  id: text("id").primaryKey(),
  content: jsonb("content").notNull(),
  updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
