import { pgTable, uuid, text, jsonb, timestamp, primaryKey } from "drizzle-orm/pg-core";
import { tenantsTable } from "./platform";

// Retain the original response even if its item is subsequently edited/deleted.
export const jobItemSubmissionsTable = pgTable("job_item_submissions", {
  tenant_id: uuid("tenant_id").notNull().references(() => tenantsTable.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  fingerprint: text("fingerprint").notNull(),
  response: jsonb("response").notNull().$type<Record<string, unknown>>(),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.tenant_id, table.key] })]);
