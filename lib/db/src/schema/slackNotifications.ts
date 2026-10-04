import { pgTable, uuid, text, jsonb, integer, timestamp, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import type { z } from "zod";

// Durable delivery and deduplication. Delivered payloads are cleared to minimise PII.
export const slackNotificationsTable = pgTable("slack_notifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  event_key: text("event_key").notNull().unique(),
  kind: text("kind").notNull(),
  payload: jsonb("payload").notNull(),
  attempts: integer("attempts").notNull().default(0),
  next_attempt_at: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  lease_until: timestamp("lease_until", { withTimezone: true }),
  delivered_at: timestamp("delivered_at", { withTimezone: true }),
  slack_ts: text("slack_ts"),
  last_error: text("last_error"),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("slack_notifications_due_idx").on(t.delivered_at, t.next_attempt_at)]);

export const insertSlackNotificationSchema: z.ZodType = createInsertSchema(slackNotificationsTable).omit({
  id: true, created_at: true,
});
export type SlackNotification = typeof slackNotificationsTable.$inferSelect;