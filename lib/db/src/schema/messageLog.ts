import { pgTable, uuid, text, timestamp, index } from "drizzle-orm/pg-core";
import { tenantsTable } from "./platform";

export const messageLogTable = pgTable("message_log", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenant_id: uuid("tenant_id").notNull().references(() => tenantsTable.id, { onDelete: "cascade" }),
  document_type: text("document_type").notNull(),
  document_id: uuid("document_id").notNull(),
  channel: text("channel").notNull(),
  recipient: text("recipient"),
  created_at: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  status: text("status").notNull(),
  provider_id: text("provider_id"),
  error: text("error"),
}, t => [index("message_log_document_idx").on(t.tenant_id, t.document_type, t.document_id, t.created_at)]);
