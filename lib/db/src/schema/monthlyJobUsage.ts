import { pgTable, uuid, date, integer, primaryKey } from "drizzle-orm/pg-core";
import { tenantsTable } from "./platform";
export const monthlyJobUsageTable = pgTable("monthly_job_usage", {
  tenant_id: uuid("tenant_id").notNull().references(() => tenantsTable.id, { onDelete: "cascade" }),
  month_start: date("month_start", { mode: "string" }).notNull(),
  jobs_created: integer("jobs_created").notNull().default(0),
}, table => [primaryKey({ columns: [table.tenant_id, table.month_start] })]);
