import { pgTable, uuid, text, integer, jsonb, timestamp, boolean, uniqueIndex } from "drizzle-orm/pg-core";
import { tenantsTable } from "./platform";
import { jobsTable } from "./jobs";

export const jobReportsTable = pgTable("job_reports", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenant_id: uuid("tenant_id").notNull().references(()=>tenantsTable.id,{onDelete:"cascade"}),
  job_id: uuid("job_id").notNull().references(()=>jobsTable.id,{onDelete:"cascade"}),
  vehicle_id: uuid("vehicle_id"), client_id: uuid("client_id"), technician_id: uuid("technician_id").notNull(),
  status: text("status").notNull().default("draft"), version: integer("version").notNull().default(1),
  revision: integer("revision").notNull().default(1), body: jsonb("body").notNull(), context: jsonb("context").notNull(),
  report_note_id: uuid("report_note_id"), submitted_at: timestamp("submitted_at",{withTimezone:true}),
  approved_at: timestamp("approved_at",{withTimezone:true}), created_at: timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),
  updated_at: timestamp("updated_at",{withTimezone:true}).notNull().defaultNow(),
},t=>[uniqueIndex("job_reports_tenant_job").on(t.tenant_id,t.job_id)]);
const child = (name:string) => pgTable(name,{
  id: uuid("id").notNull(),tenant_id:uuid("tenant_id").notNull(),report_id:uuid("report_id").notNull(),
  data:jsonb("data").notNull(),
});
export const jobReportTasksTable=child("job_report_tasks");
export const jobReportMaterialsTable=child("job_report_materials");
export const jobReportInspectionsTable=child("job_report_inspections");
export const jobReportFindingsTable=child("job_report_findings");
export const jobReportPhotosTable=child("job_report_photos");
export const jobReportHistoryTable=pgTable("job_report_history",{
  id:uuid("id").defaultRandom().primaryKey(),tenant_id:uuid("tenant_id").notNull(),report_id:uuid("report_id").notNull(),
  version:integer("version").notNull(),revision:integer("revision").notNull(),action:text("action").notNull(),
  actor_id:uuid("actor_id"),actor_name:text("actor_name").notNull(),reason:text("reason").notNull().default(""),
  snapshot:jsonb("snapshot").notNull(),created_at:timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),
});
export const jobReportAssetsTable=pgTable("job_report_assets",{
  id:uuid("id").defaultRandom().primaryKey(),tenant_id:uuid("tenant_id").notNull(),report_id:uuid("report_id").notNull(),
  uploader_id:uuid("uploader_id").notNull(),object_path:text("object_path").notNull(),content_type:text("content_type").notNull(),
  size:integer("size").notNull(),confirmed:boolean("confirmed").notNull().default(false),
  created_at:timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),
});
