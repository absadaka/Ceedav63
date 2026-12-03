import { pool } from "@workspace/db";
import { reportBodySchema, expressReportBody, recordedInspections, type ReportBody } from "../lib/completionReportSchema";
import { reportImages } from "./reportEvidence";

export const escapeReportHtml = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]!));
const text = (value: unknown) => escapeReportHtml(value).replace(/\n/g, "<br>");
const label = (value: string) => text(value.replaceAll("_", " "));
const paragraph = (value: string) => `<p style="margin:0 0 8px;font-size:13px;line-height:1.6;">${value}</p>`;
export function completionReportEmailHtml(body: ReportBody, context: Record<string, string>, version: number): string {
  body = visibleReportBody(expressReportBody(body, context.job_type));
  const section = (title: string, content: string) => content ? `<h3 style="margin:18px 0 8px;font-size:14px;">${title}</h3>${content}` : "";
  return `<div style="margin:24px 0;padding:16px;border:1px solid #e4e4e7;border-radius:8px;color:#27272a;">
    <h2 style="margin:0 0 8px;font-size:18px;">Job Completion Report</h2>
    ${paragraph(`${text(context.vehicle)} · Job ${text(context.job_ref)} · Approved version ${version}`)}
    ${paragraph(`Technician: ${text(context.technician_name)}`)}
    ${section("Work Performed", body.tasks.map(t => paragraph(`<strong>${text(t.description)}</strong> — ${label(t.status)}${t.reason ? `<br>${text(t.reason)}` : ""}`)).join(""))}
    ${section("Parts and Materials Used", body.parts.map(p => paragraph(`${text(p.name)} — ${p.quantity} ${text(p.unit)} · ${label(p.status)}`)).join(""))}
    ${section("Inspection Results", body.inspections.map(i => paragraph(`<strong>${text(i.name)}</strong>: ${label(i.status)}${i.reading !== null ? ` · ${i.reading} ${text(i.unit)}` : ""}${i.comments ? `<br>${text(i.comments)}` : ""}`)).join(""))}
    ${section("Additional Findings", body.findings.map(f => paragraph(`<strong>${label(f.severity)}</strong>: ${text(f.description)}${f.recommendation ? `<br>${text(f.recommendation)}` : ""}<br>${label(f.timing)}`)).join(""))}
    ${section("Photos and Evidence", body.photos.map(p => `<div style="margin:12px 0;"><p>${label(p.label)}</p><img src="cid:report-${p.asset_id}" alt="${escapeReportHtml(p.caption || p.label)}" style="display:block;width:100%;max-width:480px;height:auto;">${paragraph(text(p.caption))}${p.annotation ? paragraph(text(p.annotation)) : ""}</div>`).join(""))}
    ${body.visibility?.comments === false ? "" : section("Work Summary", paragraph(text(body.comments)))}
  </div>`;
}

export async function approvedInvoiceReport(tenantId: string, jobId: string) {
  const { rows: [report] } = await pool.query(`SELECT r.* FROM job_reports r
    JOIN jobs j ON j.id=r.job_id AND j.tenant_id=r.tenant_id
    WHERE r.tenant_id=$1 AND r.job_id=$2 AND r.status='approved'
    AND j.type IS DISTINCT FROM 'express_job'`, [tenantId, jobId]);
  if (!report) return undefined;
  const body = expressReportBody(reportBodySchema.parse(report.body), report.context?.job_type);
  const images = await reportImages(pool, tenantId, report);
  return {
    report,
    body,
    images,
    summary: shortReportSummary((body.visibility?.comments === false ? "" : body.comments) || `${body.tasks.filter(t => t.status === "completed").length} work items completed. Approved completion report attached.`),
    html: completionReportEmailHtml(body, report.context, report.version),
    attachments: [...new Set(visibleReportBody(body).photos.map(p => p.asset_id))].map(id => ({
      filename: `report-photo-${id}.jpg`, content: images[id], contentId: `report-${id}`,
    })),
  };
}

function visibleReportBody(body: ReportBody): ReportBody {
  return { ...body,
    inspections: body.visibility?.inspections === false ? [] : recordedInspections(body.inspections),
    findings: body.visibility?.findings === false ? [] : body.findings,
    photos: body.visibility?.photos === false ? [] : body.photos,
    comments: body.visibility?.comments === false ? "" : body.comments,
  };
}

export function shortReportSummary(value: string): string {
  const line = value.replace(/\s+/g, " ").trim();
  return line.length > 160 ? `${line.slice(0, 157).trimEnd()}…` : line;
}
