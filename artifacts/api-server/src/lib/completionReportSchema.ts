import { z } from "zod";

/** Express keeps tasks, materials and final comments; legacy details stay stored. */
export function expressReportBody<T extends { visibility?: Partial<Record<"inspections" | "findings" | "photos" | "comments", boolean>> }>(body: T, jobType: string | null | undefined): T {
  return jobType === "express_job"
    ? { ...body, visibility: { ...body.visibility, inspections: false, findings: false, photos: false } }
    : body;
}
const text = (max=2000) => z.string().trim().max(max);
const id = z.string().uuid();
export const reportBodySchema = z.object({
  tasks: z.array(z.object({
    id, source_id: id.nullable().optional(), description: text(500).min(1),
    status: z.enum(["completed","partial","not_completed"]), reason: text().default(""),
  }).strict()).max(100),
  parts: z.array(z.object({
    id, source_id: id.nullable().optional(), catalog_id: id.nullable().optional(),
    name: text(500).min(1), quantity: z.number().min(0).max(99999), unit: text(30).default(""),
    status: z.enum(["installed","not_installed","returned"]),
  }).strict()).max(100),
  inspections: z.array(z.object({
    id, name: text(100).min(1), status: z.enum(["good","attention","critical","not_inspected","not_applicable"]),
    reading: z.number().finite().nullable().default(null), unit: text(30).default(""),
    comments: text().default(""),
  }).strict()).max(50),
  findings: z.array(z.object({
    id, description: text().min(1), severity: z.enum(["informational","attention","critical"]),
    recommendation: text().default(""), timing: z.enum(["immediate","next_service"]),
  }).strict()).max(50),
  photos: z.array(z.object({
    id, asset_id: id, label: z.enum(["before","after","evidence"]), caption: text(500).default(""),
    annotation: text(1000).default(""), related_id: id.nullable().default(null),
  }).strict()).max(30),
  comments: text(10000),
  visibility: z.object({
    inspections: z.boolean().optional(), findings: z.boolean().optional(),
    photos: z.boolean().optional(), comments: z.boolean().optional(),
  }).strict().optional(),
}).strict();
export type ReportBody = z.infer<typeof reportBodySchema>;
export const saveReportSchema = z.object({ revision: z.number().int().min(1), body: reportBodySchema }).strict();
export const actionSchema = z.object({
  revision: z.number().int().min(1), action: z.enum(["submit","approve","reject","amend"]),
  reason: text().default(""),
}).strict();
/** Customer documents omit untouched default checks; a note or reading still counts as recorded. */
export function recordedInspections<T extends { status: string; reading: number | null; comments: string }>(rows: T[]): T[] {
  return rows.filter(i => i.status !== "not_inspected" || i.reading !== null || !!i.comments);
}
export const inspectionNames = ["Engine condition","Battery","Brake pads","Tyres","Coolant level","Suspension","Lights","AC system"];
export function submissionErrors(body: ReportBody) {
  const errors: string[] = [];
  if (!body.tasks.length || !body.tasks.some(t=>t.status==="completed"||t.status==="partial")) errors.push("Record at least one completed or partially completed task.");
  if (body.tasks.some(t=>t.status!=="completed"&&!t.reason)) errors.push("Explain each incomplete or partially completed task.");
  if (!body.comments) errors.push("Add final technician comments.");
  return errors;
}
export function customerReportText(body: ReportBody) {
  return [
    "Work performed", ...body.tasks.map(t=>`${t.description}: ${t.status.replaceAll("_"," ")}${t.reason?` — ${t.reason}`:""}`),
    "Parts and materials", ...body.parts.map(p=>`${p.name} — ${p.quantity} ${p.unit}, ${p.status.replaceAll("_"," ")}`),
    ...(body.visibility?.inspections === false || !recordedInspections(body.inspections).length ? [] : ["Inspection results", ...recordedInspections(body.inspections).map(i=>`${i.name}: ${i.status.replaceAll("_"," ")}${i.reading!==null?` (${i.reading} ${i.unit})`:""}${i.comments?` — ${i.comments}`:""}`)]),
    ...(body.visibility?.findings === false ? [] : body.findings.map(f=>`${f.severity}: ${f.description}. ${f.recommendation} (${f.timing.replaceAll("_"," ")})`)),
    ...(body.visibility?.comments === false ? [] : [body.comments]),
  ].join("\n");
}
