import PDFDocument from "pdfkit";
import { loadFonts, type CompletionReportPdfInput } from "./completionReportPdf";
import { reportCarLogo } from "./reportCarLogo";

export interface InvoiceAttachmentInput {
  shop: { name: string; address?: string | null; phone?: string | null; email?: string | null; vatNumber?: string | null };
  ref: string;
  status: string;
  date: Date | string;
  dueDate?: Date | string | null;
  customer: { name?: string | null; email?: string | null; phone?: string | null };
  vehicle?: string;
  currency: string;
  lines: { description: string; qty: string; unit_price: string; line_total: string; discount?: string }[];
  subtotal: string;
  discount: string;
  taxRate: string;
  taxAmount: string;
  total: string;
  paid: string;
  advance: string;
  notes?: string | null;
  report?: CompletionReportPdfInput;
}

type Block = { title: string; lines: string[] };
export class InvoiceAttachmentError extends Error {}
const human = (s: string) => s.replaceAll("_", " ");
const date = (d: Date | string) => new Date(d).toLocaleDateString("en-GB", { timeZone: "Asia/Dubai" });

/** Exactly one invoice page and one approved report page. Never silently clip content. */
export async function invoiceAttachment(input: InvoiceAttachmentInput): Promise<Buffer> {
  const { report } = input;
  if (report && report.report.status !== "approved") throw new Error("Only approved completion reports can be attached.");
  const fonts = loadFonts();
  const doc = new PDFDocument({ size: "A4", margin: 36, compress: false });
  doc.registerFont("Body", fonts.regular).registerFont("Bold", fonts.bold);
  const chunks: Buffer[] = [];
  doc.on("data", chunk => chunks.push(chunk));
  const output = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const width = 523;
  const money = (v: string | number) => `${input.currency} ${Number(v).toFixed(2)}`;
  function heading(title: string, subtitle: string, page: number) {
    doc.rect(36, 36, width, 4).fill("#161aff");
    doc.font("Bold").fontSize(19).fillColor("#101522").text(title, 36, 55, { width: width - 65 });
    doc.font("Body").fontSize(9).fillColor("#64748b").text(subtitle, 36, 84, { width: width - 65 });
    doc.fontSize(8).text(`${input.ref} · Page ${page} of ${report ? 2 : 1}`, 36, 790, { width, align: "right", lineBreak: false });
  }
  // Measure all text first and reduce spacing/font size only within readable bounds.
  function blocks(items: Block[], top: number, bottom: number) {
    let size = 10;
    const height = () => items.reduce((sum, block) => {
      doc.font("Bold").fontSize(size + 1);
      sum += doc.heightOfString(block.title, { width }) + 8;
      doc.font("Body").fontSize(size);
      return sum + block.lines.reduce((n, line) => n + doc.heightOfString(line, { width, lineGap: 1 }) + 3, 0) + 9;
    }, 0);
    while (size > 8 && height() > bottom - top) size -= 0.5;
    if (height() > bottom - top) throw new InvoiceAttachmentError("This document has too much content for the two-page email PDF. Shorten the invoice/report or reduce its photos before sending; no content was omitted.");
    let y = top;
    for (const block of items) {
      doc.font("Bold").fontSize(size + 1).fillColor("#161aff").text(block.title, 36, y, { width });
      y = doc.y + 8;
      doc.font("Body").fontSize(size).fillColor("#1f2937");
      for (const line of block.lines) {
        doc.text(line, 36, y, { width, lineGap: 1 });
        y = doc.y + 3;
      }
      y += 9;
    }
  }
  heading(input.shop.vatNumber ? "Tax Invoice" : "Invoice", `${input.ref} · ${human(input.status)} · ${date(input.date)}`, 1);
  const paid = Number(input.paid) + Number(input.advance);
  blocks([
    { title: input.shop.name, lines: [input.shop.address, [input.shop.phone, input.shop.email].filter(Boolean).join(" · "), input.shop.vatNumber ? `TRN: ${input.shop.vatNumber}` : ""].filter(Boolean) as string[] },
    { title: "Billed to", lines: [input.customer.name || "Customer", [input.customer.email, input.customer.phone].filter(Boolean).join(" · "), input.vehicle, input.dueDate ? `Due: ${date(input.dueDate)}` : ""].filter(Boolean) as string[] },
    { title: "Invoice items", lines: input.lines.map(l => `${l.description}\n${l.qty} × ${money(l.unit_price)}${Number(l.discount) ? ` · Discount ${money(l.discount!)}` : ""}     Total ${money(l.line_total)}`) },
    { title: "Totals", lines: [
      `Subtotal: ${money(input.subtotal)}    Discount: ${money(input.discount)}`,
      `VAT (${input.taxRate}%): ${money(input.taxAmount)}`,
      `Invoice total: ${money(input.total)}`,
      `Advance: ${money(input.advance)}    Payments: ${money(input.paid)}`,
      `Balance due: ${money(Math.max(0, Number(input.total) - paid))}`,
    ] },
    ...(input.notes ? [{ title: "Notes", lines: [input.notes] }] : []),
  ], 120, 780);
  if (report) {
    const { body, context } = report;
    const logo = await reportCarLogo(context.vehicle_make || context.vehicle?.split(" ")[0] || "");
    doc.addPage();
    heading("Job Completion Report", `${context.job_ref} · Approved version ${report.report.version}`, 2);
    if (logo) doc.image(logo, 510, 53, { fit: [45, 45] });
    const photoRows = Math.ceil(body.photos.length / 4);
    const photoHeight = photoRows * 100;
    const photoBlocks: Block[] = body.photos.length ? [{
      title: "Photo notes",
      lines: body.photos.map((p, i) => `${i + 1}. ${human(p.label)}${p.caption ? ` — ${p.caption}` : ""}${p.annotation ? ` · ${p.annotation}` : ""}`),
    }] : [];
    blocks([
      { title: context.vehicle || "Vehicle", lines: [
        `Plate: ${context.plate || "—"} · VIN: ${context.vin || "—"}`,
        `Customer: ${context.customer_name || input.customer.name || "Customer"} · Technician: ${context.technician_name || "—"}`,
        ...(report.report.approved_at ? [`Approved: ${date(report.report.approved_at)}`] : []),
      ] },
      { title: "Work performed", lines: body.tasks.map(t => `${t.description} — ${human(t.status)}${t.reason ? ` · ${t.reason}` : ""}`) },
      ...(body.parts.length ? [{ title: "Parts and materials", lines: body.parts.map(p => `${p.name} · ${p.quantity} ${p.unit} · ${human(p.status)}`) }] : []),
      ...(body.inspections.length ? [{ title: "Inspection results", lines: body.inspections.map(i => `${i.name}: ${human(i.status)}${i.reading !== null ? ` · ${i.reading} ${i.unit}` : ""}${i.comments ? ` · ${i.comments}` : ""}`) }] : []),
      ...(body.findings.length ? [{ title: "Additional findings", lines: body.findings.map(f => `${human(f.severity)}: ${f.description}${f.recommendation ? ` · ${f.recommendation}` : ""} · ${human(f.timing)}`) }] : []),
      ...(body.comments ? [{ title: "Technician’s final comments", lines: [body.comments] }] : []),
      ...photoBlocks,
    ], 120, 780 - photoHeight);
    for (const [i, photo] of body.photos.entries()) {
      const bytes = report.images[photo.asset_id];
      if (!bytes) throw new InvoiceAttachmentError("A report photo could not be loaded. Please retry; the email was not sent.");
      const x = 36 + (i % 4) * 133, y = 780 - photoHeight + Math.floor(i / 4) * 100;
      doc.image(bytes, x, y, { fit: [120, 76], align: "center", valign: "center" });
      doc.font("Body").fontSize(8).text(`Photo ${i + 1}`, x, y + 80, { width: 120 });
    }
  }
  doc.end();
  return output;
}
