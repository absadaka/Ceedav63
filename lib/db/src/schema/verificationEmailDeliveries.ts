import { index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { emailVerificationTokensTable, usersTable } from "./platform";

// No bearer token or rendered link is persisted here.
export const verificationEmailDeliveriesTable = pgTable("verification_email_deliveries", {
  id: uuid("id").primaryKey().references(() => emailVerificationTokensTable.id, { onDelete: "cascade" }),
  user_id: uuid("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  environment: text("environment").notNull(),
  recipient: text("recipient").notNull(),
  user_name: text("user_name").notNull(),
  tenant_id: uuid("tenant_id"),
  shop_name: text("shop_name").notNull(),
  verify_base_url: text("verify_base_url").notNull(),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  next_attempt_at: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  sent_at: timestamp("sent_at", { withTimezone: true }),
  last_error: text("last_error"),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [index("verification_email_due_idx").on(t.environment, t.status, t.next_attempt_at)]);

export const insertVerificationEmailDeliverySchema = createInsertSchema(verificationEmailDeliveriesTable);
export type VerificationEmailDelivery = typeof verificationEmailDeliveriesTable.$inferSelect;
