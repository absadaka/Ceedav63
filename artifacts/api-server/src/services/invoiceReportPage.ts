import { drawPoweredByCeeda } from "./reportBranding";
import type { CompletionReportPdfInput } from "./completionReportPdf";
import { expressReportBody, recordedInspections } from "../lib/completionReportSchema";

const C = { ink: "#101828", muted: "#667085", blue: "#161aff", line: "#e0e5ee", light: "#f3f5fa" };
const human = (s: string) => s.replaceAll("_", " ").replace(/^./, c => c.toUpperCase());
type Row = { text: string; status?: string };
type Card = { title: string; number: string; rows: Row[]; photos?: boolean };

export function drawInvoiceReportPage(doc: PDFKit.PDFDocument, report: CompletionReportPdfInput, shopName: string, shopLogo: Buffer | null, carLogo: Buffer | null) {
  const { context } = report;
  const reportBody = expressReportBody(report.body, context.job_type);
  const body = { ...reportBody, inspections: recordedInspections(reportBody.inspections) };
  const W = 543, X = 26, gap = 12, col = (W - gap) / 2;
  const text = (s: string, x: number, y: number, width: number, size = 9, bold = false, color = C.ink) => {
    doc.font(bold ? "Bold" : "Body").fontSize(size).fillColor(color).text(s, x, y, { width, lineGap: 1 });
    return doc.y;
  };
  const height = (s: string, width: number, size: number, bold = false) => {
    doc.font(bold ? "Bold" : "Body").fontSize(size);
    return doc.heightOfString(s || " ", { width, lineGap: 1 });
  };
  const box = (x: number, y: number, w: number, h: number, fill = "#ffffff") => {
    doc.roundedRect(x, y, w, h, 9).fillAndStroke(fill, C.line);
  };
  const tone = (s = "") => /^(completed|installed|good|passed)$/.test(s) ? ["#15803d", "#dcfce7"] : /attention|pending|partial/.test(s) ? ["#a15c07", "#fff1c2"] : /critical|failed/.test(s) ? ["#b42318", "#fee4e2"] : ["#475467", "#eaecf0"];
  const badge = (s: string, x: number, y: number, w: number, size: number) => {
    const [fg, bg] = tone(s);
    const h = Math.max(17, height(human(s), w - 12, size) + 6);
    doc.roundedRect(x, y, w, h, 7).fill(bg);
    text(human(s), x + 6, y + 3, w - 12, size, true, fg);
    return h;
  };
  const tasks: Card = { number: "1", title: "Work performed", rows: body.tasks.map(t => ({ text: t.description + (t.reason ? `\n${t.reason}` : ""), status: t.status })) };
  const parts: Card = { number: "2", title: "Parts and materials used", rows: body.parts.map(p => ({ text: `${p.name}\n${p.quantity} ${p.unit}`, status: p.status })) };
  const inspections: Card = { number: "3", title: "Inspection results", rows: body.inspections.map(i => ({ text: `${i.name}${i.reading !== null ? ` · ${i.reading} ${i.unit}` : ""}${i.comments ? `\n${i.comments}` : ""}`, status: i.status })) };
  const findings: Card = { number: "4", title: "Additional findings", rows: body.findings.map(f => ({ text: `${f.description}${f.recommendation ? `\n${f.recommendation}` : ""}\n${human(f.timing)}`, status: f.severity })) };
  const photos: Card = { number: "5", title: "Photos and evidence", rows: [], photos: true };
  const left = [tasks, ...(body.visibility?.inspections === false || !body.inspections.length ? [] : [inspections])];
  const right = [parts, ...(body.visibility?.findings === false ? [] : [findings]), ...(body.visibility?.photos === false ? [] : [photos])];
  function rowHeight(row: Row, size: number) {
    return Math.max(height(row.text, col - 110, size), row.status ? height(human(row.status), 66, size - 1) + 6 : 0, 18) + 12;
  }
  function photoHeight(size: number) {
    let h = 0;
    for (let i = 0; i < body.photos.length; i += 2) {
      h += 80 + Math.max(...body.photos.slice(i, i + 2).map(p => height([human(p.label), p.caption, p.annotation].filter(Boolean).join(" · "), (col - 36) / 2, size - 1))) + 12;
    }
    return h;
  }
  function cardHeight(card: Card, size: number) {
    return 42 + (card.photos ? (body.photos.length ? photoHeight(size) : 22) : (card.rows.length ? card.rows.reduce((n, r) => n + rowHeight(r, size), 0) : 22)) + 8;
  }
  const total = (cards: Card[], size: number) => cards.reduce((n, c) => n + cardHeight(c, size) + gap, -gap);
  let size = 9;
  const commentsHeight = () => body.visibility?.comments === false ? 0 : Math.max(66, height(body.comments || "No additional comments.", W - 32, size) + 47);
  while (size > 8 && Math.max(total(left, size), total(right, size)) + commentsHeight() + 12 > 557) size -= 0.5;
  if (Math.max(total(left, size), total(right, size)) + commentsHeight() + 12 > 557) throw new Error("The completion report has too much content for its report page. Shorten the report or reduce its photos before sending; no content was omitted.");

  doc.rect(0, 0, 595.28, 841.89).fill("#f5f7fb");
  if (shopLogo) doc.image(shopLogo, X, 26, { fit: [170, 45], valign: "center" });
  else text(shopName, X, 34, 300, 19, true);
  doc.roundedRect(399, 33, 170, 27, 13).fill("#e7ebff");
  text("Approved completion report", 410, 42, 150, 8, true, C.blue);

  doc.roundedRect(X, 87, W, 119, 10).fill("#111827");
  text("JOB COMPLETION REPORT", X + 16, 102, W - 115, 18, true, "#ffffff");
  text(`${shopName} · Version ${report.report.version}`, X + 16, 130, W - 115, 9, false, "#c9d2e4");
  if (carLogo) {
    doc.roundedRect(493, 98, 62, 50, 8).fill("#ffffff");
    doc.image(carLogo, 502, 103, { fit: [44, 40], align: "center", valign: "center" });
  }
  const meta = [
    ["Vehicle", context.vehicle || "Vehicle"],
    ["Job card", context.job_ref],
    ["Technician", context.technician_name || "—"],
  ];
  meta.forEach(([label, value], i) => {
    const xx = X + 16 + i * 174;
    text(label, xx, 160, 162, 8, false, "#b8c4dc");
    text(value, xx, 174, 162, 10, true, "#ffffff");
  });
  // Identity is part of the document; never substitute a stock photo for the actual car.
  const identity = `Plate: ${context.plate || "—"}   ·   VIN: ${context.vin || "—"}   ·   Customer: ${context.customer_name || "—"}`;
  const identityH = height(identity, W, 7);
  text(identity, X, 211, W, 7, false, C.muted);
  const start = 224 + Math.max(0, identityH - 9);
  if (start + Math.max(total(left, size), total(right, size)) + commentsHeight() + 12 > 790) throw new Error("Report identity and details exceed the report page layout.");
  function card(card: Card, x: number, y: number) {
    const h = cardHeight(card, size);
    box(x, y, col, h);
    doc.roundedRect(x + 11, y + 11, 19, 19, 5).fill("#edf0ff");
    text(card.number, x + 17, y + 15, 12, 9, true, C.blue);
    text(card.title, x + 37, y + 15, col - 47, 10, true);
    let yy = y + 41;
    if (card.photos) {
      if (!body.photos.length) text("No photos attached.", x + 12, yy, col - 24, size, false, C.muted);
      for (let i = 0; i < body.photos.length; i += 2) {
        const pair = body.photos.slice(i, i + 2);
        const pw = (col - 36) / 2;
        let captionH = 0;
        pair.forEach((p, j) => {
          const bytes = report.images[p.asset_id];
          if (!bytes) throw new Error("A report photo could not be loaded. Please retry; the email was not sent.");
          const xx = x + 12 + j * (pw + 12);
          doc.roundedRect(xx, yy, pw, 76, 5).fill(C.light);
          doc.image(bytes, xx, yy, { fit: [pw, 76], align: "center", valign: "center" });
          const caption = [human(p.label), p.caption, p.annotation].filter(Boolean).join(" · ");
          captionH = Math.max(captionH, height(caption, pw, size - 1));
          text(caption, xx, yy + 80, pw, size - 1, false, C.muted);
        });
        yy += 80 + captionH + 12;
      }
    } else {
      if (!card.rows.length) text("None recorded.", x + 12, yy, col - 24, size, false, C.muted);
      for (const [i, row] of card.rows.entries()) {
        const rh = rowHeight(row, size);
        if (i % 2 === 0) doc.roundedRect(x + 9, yy - 3, col - 18, rh - 2, 4).fill(card === findings ? "#fffaeb" : C.light);
        text(row.text, x + 14, yy + 2, col - 110, size);
        if (row.status) badge(row.status, x + col - 88, yy + 1, 76, size - 1);
        yy += rh;
      }
    }
    return y + h + gap;
  }
  let ly = start, ry = start;
  for (const c of left) ly = card(c, X, ly);
  for (const c of right) ry = card(c, X + col + gap, ry);
  const cy = Math.max(ly, ry);
  if (body.visibility?.comments !== false) {
  box(X, cy, W, commentsHeight());
  text("6   Work Summary", X + 14, cy + 13, W - 28, 11, true);
  text(body.comments || "No additional comments.", X + 16, cy + 36, W - 32, size, false, "#344054");
  }
  text(`Approved${report.report.approved_at ? ` · ${new Date(report.report.approved_at).toLocaleDateString("en-GB", { timeZone: "Asia/Dubai" })}` : ""}`, X, 809, 300, 7, false, C.muted);
  drawPoweredByCeeda(doc, X, 826, "Bold");
}
