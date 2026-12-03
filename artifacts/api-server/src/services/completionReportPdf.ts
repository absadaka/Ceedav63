import PDFDocument from "pdfkit";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expressReportBody, recordedInspections, type ReportBody } from "../lib/completionReportSchema";
import { reportCarLogo } from "./reportCarLogo";
import { reportShopLogo } from "./reportShopLogo";
import { drawPoweredByCeeda } from "./reportBranding";

export interface CompletionReportPdfContext {
  job_id?: string; job_ref: string; job_type?: string; job_status?: string;
  vehicle: string; vehicle_make?: string; vin: string; plate: string; customer_name: string; technician_name: string; workshop_name: string;
}
export interface CompletionReportPdfInput {
  shop?: { name: string; logoUrl?: string | null; tenantId?: string };
  report: { id?: string; status: "draft" | "submitted" | "approved" | "rejected"; version: number; submitted_at?: string | Date | null; approved_at?: string | Date | null };
  context: CompletionReportPdfContext;
  body: ReportBody;
  images: Record<string, Buffer>;
}

// Unicode font (DejaVu Sans covers Latin, Arabic, Cyrillic, etc.). Bundled in src/assets/fonts.
function fontCandidates(file: string) {
  const out: string[] = [];
  try { const here = path.dirname(fileURLToPath(import.meta.url)); out.push(path.join(here, "../assets/fonts", file), path.join(here, "assets/fonts", file), path.join(here, "../src/assets/fonts", file)); } catch { /* not ESM */ }
  out.push(path.join(process.cwd(), "dist/assets/fonts", file), path.join(process.cwd(), "artifacts/api-server/dist/assets/fonts", file), path.join(process.cwd(), "src/assets/fonts", file), path.join(process.cwd(), "artifacts/api-server/src/assets/fonts", file), path.join("/usr/share/fonts/truetype/dejavu", file));
  return out;
}
let fontCache: { regular: Buffer; bold: Buffer } | undefined;
export function loadFonts() {
  if (fontCache !== undefined) return fontCache;
  const find = (f: string) => { for (const c of fontCandidates(f)) { try { return fs.readFileSync(c); } catch { /* next */ } } return null; };
  const regular = find("DejaVuSans.ttf"), bold = find("DejaVuSans-Bold.ttf");
  if (!regular || !bold) throw new Error("Completion report PDF fonts are missing (DejaVuSans.ttf / DejaVuSans-Bold.ttf). Ensure assets/fonts is deployed with the server.");
  fontCache = { regular, bold };
  return fontCache;
}
let F_REG = "Helvetica", F_BOLD = "Helvetica-Bold";

const A4 = { w: 595.28, h: 841.89 };
const M = 36, CW = A4.w - M * 2, BOTTOM = A4.h - 46;
const C = {
  ink: "#101522", text: "#1f2937", mute: "#64748b", line: "#e2e8f0", soft: "#f1f5f9", page: "#f7f8fb",
  blue: "#161aff", blueSoft: "#eef0ff",
  good: "#15803d", goodBg: "#dcfce7", warn: "#b45309", warnBg: "#fef3c7", bad: "#b91c1c", badBg: "#fee2e2",
  grey: "#475569", greyBg: "#e2e8f0", info: "#0369a1", infoBg: "#e0f2fe",
};
const tone = (k: "good" | "warn" | "bad" | "grey" | "info") => ({ good: [C.good, C.goodBg], warn: [C.warn, C.warnBg], bad: [C.bad, C.badBg], grey: [C.grey, C.greyBg], info: [C.info, C.infoBg] }[k]) as [string, string];
const human = (s: string) => s.replace(/_/g, " ").replace(/^\w/, c => c.toUpperCase());
const fmtDate = (d?: string | Date | null) => d ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Dubai" }) : "";
// fontkit shapes each Arabic word correctly but drops spaces and keeps logical word order in mixed runs.
// Reorder consecutive Arabic words visually and join with no-break spaces so names read correctly.
const AR = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
const AR_RUN = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]+(?: +[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]+)+/g;
const fix = (t: string) => AR.test(t) ? t.replace(AR_RUN, run => run.split(/ +/).reverse().join("\u00A0")) : t;
const num = (n: number) => Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);

export async function renderCompletionReportPdf({ report, context, body, images, shop }: CompletionReportPdfInput): Promise<Buffer> {
  body = expressReportBody(body, context.job_type);
  body = { ...body, inspections: recordedInspections(body.inspections) };
  const make = context.vehicle_make || context.vehicle?.match(/^(?:Land Rover|Range Rover|Alfa Romeo|Aston Martin|Rolls Royce|Mercedes Benz|General Motors)/i)?.[0] || context.vehicle?.split(" ")[0] || "";
  const carLogo = await reportCarLogo(make);
  const shopLogo = await reportShopLogo(shop?.logoUrl, shop?.tenantId);
  const fonts = loadFonts(); // throws explicitly if fonts are not deployed
  const doc = new PDFDocument({ size: "A4", margins: { top: M, bottom: A4.h - BOTTOM, left: M, right: M }, bufferPages: true, info: { Title: `Job Completion Report ${context.job_ref}`, Author: context.workshop_name || "CEEDA" } });
  doc.registerFont("Body", fonts.regular); doc.registerFont("Body-Bold", fonts.bold); F_REG = "Body"; F_BOLD = "Body-Bold";
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((res, rej) => { doc.on("end", () => res(Buffer.concat(chunks))); doc.on("error", rej); });

  let y = M;
  const newPage = () => { doc.addPage(); y = M; };
  const ensure = (h: number) => { if (y + h > BOTTOM) newPage(); };
  const h = (t: string, w: number, size: number, bold = false) => { doc.font(bold ? F_BOLD : F_REG).fontSize(size); return doc.heightOfString(fix(t || " "), { width: w, lineGap: 1 }); };
  // Free-flowing paragraph: pdfkit wraps and adds pages itself (bottom margin == BOTTOM), so nothing is clipped.
  const flow = (t: string, x: number, w: number, size: number, color = C.text, bold = false) => {
    ensure(Math.min(h(t, w, size, bold), size * 2.6));
    doc.font(bold ? F_BOLD : F_REG).fontSize(size).fillColor(color).text(fix(t || ""), x, y, { width: w, lineGap: 1 });
    y = doc.y + 2;
  };
  const LONG = 260; // rows taller than this switch to paginated paragraph layout
  const txt = (t: string, x: number, yy: number, w: number, size: number, color = C.text, bold = false, align: "left" | "center" | "right" = "left") => {
    doc.font(bold ? F_BOLD : F_REG).fontSize(size).fillColor(color).text(fix(t || ""), x, yy, { width: w, lineGap: 1, align });
  };
  const pill = (label: string, x: number, yy: number, k: Parameters<typeof tone>[0], w?: number) => {
    const [fg, bg] = tone(k); doc.font(F_BOLD).fontSize(8);
    const pw = w ?? doc.widthOfString(label) + 18;
    doc.roundedRect(x, yy, pw, 15, 7.5).fill(bg);
    doc.circle(x + 8, yy + 7.5, 2.3).fill(fg);
    doc.fillColor(fg).text(label, x + 13, yy + 4, { width: pw - 16, lineBreak: false });
    return pw;
  };
  const section = (title: string, minFollow = 40) => {
    ensure(34 + minFollow); y += 8;
    doc.rect(M, y + 2, 3, 13).fill(C.blue);
    txt(title, M + 10, y, CW - 10, 13, C.ink, true);
    y += 22;
  };

  // ── Brand header ──
  doc.rect(0, 0, A4.w, 6).fill(C.blue);
  if (shopLogo) doc.image(shopLogo, M, y, { fit: [170, 28], valign: "center" });
  else txt(shop?.name || context.workshop_name || "Workshop", M, y, CW, 20, C.ink, true);
  y += 34;
  txt("Job Completion Report", M, y, CW - 150, 20, C.ink, true);
  const statusKind = ({ draft: "grey", submitted: "info", approved: "good", rejected: "bad" } as const)[report.status];
  const label = `${report.status.toUpperCase()} · v${report.version}`;
  doc.font(F_BOLD).fontSize(8); const lw = doc.widthOfString(label) + 22;
  pill(label, M + CW - lw, y + 5, statusKind, lw);
  y += 28;
  const dates = [report.submitted_at && `Submitted ${fmtDate(report.submitted_at)}`, report.approved_at && `Approved ${fmtDate(report.approved_at)}`].filter(Boolean).join("  ·  ");
  if (dates) { txt(dates, M, y, CW, 8.5, C.mute); y += 14; }
  if (report.status === "draft" || report.status === "rejected") { txt("Preview — not yet approved by the workshop.", M, y, CW, 8.5, C.warn, true); y += 14; }

  // ── Vehicle card ──
  const colW = [CW * 0.46, CW * 0.24, CW * 0.30];
  const vLines = [`VIN: ${context.vin || "—"}`, context.plate ? `Plate: ${context.plate}` : "", context.customer_name ? `Customer: ${context.customer_name}` : ""].filter(Boolean);
  const logoSpace = carLogo ? 48 : 0;
  const vehicleWidth = colW[0] - 24 - logoSpace;
  const vehicleHeadingHeight = Math.max(carLogo ? 46 : 0, h(context.vehicle || "Vehicle", vehicleWidth, 14, true));
  const cardH = Math.max(70, 22 + vehicleHeadingHeight + vLines.length * 12);
  doc.roundedRect(M, y, CW, cardH, 8).fillAndStroke(C.page, C.line);
  if (carLogo) doc.image(carLogo, M + 10, y + 14, { fit: [40,40], align: "center", valign: "center" });
  txt(context.vehicle || "Vehicle", M + 14 + logoSpace, y + 12, vehicleWidth, 14, C.ink, true);
  let vy = y + 14 + vehicleHeadingHeight;
  for (const l of vLines) { txt(l, M + 14, vy, colW[0] - 24, 8.5, C.mute); vy += 12; }
  let cx = M + colW[0];
  for (const [k, v, w] of [["Job #", context.job_ref, colW[1]], ["Technician", context.technician_name || "—", colW[2]]] as [string, string, number][]) {
    doc.moveTo(cx, y + 12).lineTo(cx, y + cardH - 12).strokeColor(C.line).stroke();
    txt(k, cx + 14, y + 14, w - 24, 8.5, C.mute); txt(v, cx + 14, y + 27, w - 24, 13, C.ink, true); cx += w;
  }
  y += cardH + 6;

  // ── Work performed ──
  section("Work Performed");
  if (!body.tasks.length) { txt("No tasks recorded.", M + 10, y, CW, 9.5, C.mute); y += 16; }
  for (const t of body.tasks) {
    const k = t.status === "completed" ? "good" : t.status === "partial" ? "warn" : "bad";
    const lab = t.status === "completed" ? "Completed" : t.status === "partial" ? "Partially completed" : "Not completed";
    const tw = CW - 170;
    const rh = Math.max(22, 10 + h(t.description, tw, 9.5, true) + (t.reason ? h(`Reason: ${t.reason}`, tw, 8.5) + 2 : 0));
    if (rh > LONG) {
      ensure(26); doc.roundedRect(M + 10, y, CW - 10, 22, 4).fill(C.soft);
      doc.roundedRect(M + 18, y + 6, 10, 10, 2).fill(tone(k)[0]); pill(lab, M + CW - 118, y + 4, k, 110); y += 26;
      flow(t.description, M + 38, CW - 48, 9.5, C.text, true);
      if (t.reason) flow(`Reason: ${t.reason}`, M + 38, CW - 48, 8.5, C.mute);
      ensure(6); doc.moveTo(M + 10, y + 2).lineTo(M + CW, y + 2).strokeColor(C.line).stroke(); y += 6;
      continue;
    }
    ensure(rh + 3);
    doc.roundedRect(M + 10, y, CW - 10, rh, 4).fill(C.soft);
    const [fg] = tone(k);
    doc.roundedRect(M + 18, y + 6, 10, 10, 2).fill(fg);
    if (t.status === "completed") doc.moveTo(M + 20.5, y + 11).lineTo(M + 22.5, y + 13.5).lineTo(M + 26, y + 8.5).lineWidth(1.4).strokeColor("#fff").stroke().lineWidth(1);
    txt(t.description, M + 38, y + 6, tw, 9.5, C.text, true);
    if (t.reason) txt(`Reason: ${t.reason}`, M + 38, y + 8 + h(t.description, tw, 9.5, true), tw, 8.5, C.mute);
    pill(lab, M + CW - 118, y + 4, k, 110);
    y += rh + 3;
  }

  // ── Parts ──
  section("Parts and Materials Used");
  if (!body.parts.length) { txt("No parts or materials recorded.", M + 10, y, CW, 9.5, C.mute); y += 16; }
  else {
    const cols = [M + 10, M + CW - 230, M + CW - 120], nameW = CW - 250;
    const head = () => { doc.rect(M + 10, y, CW - 10, 18).fill(C.greyBg); txt("Item", cols[0] + 8, y + 5, nameW, 8.5, C.ink, true); txt("Quantity", cols[1], y + 5, 100, 8.5, C.ink, true, "center"); txt("Status", cols[2] + 4, y + 5, 110, 8.5, C.ink, true); y += 18; };
    ensure(40); head();
    for (const p of body.parts) {
      const qtyText = `${num(p.quantity)}${p.unit ? ` ${p.unit}` : ""}`;
      const rh = Math.max(22, 10 + h(p.name, nameW, 9.5), 10 + h(qtyText, 100, 9.5));
      if (y + rh > BOTTOM) { newPage(); head(); }
      if (rh > LONG) {
        pill(human(p.status), cols[2] + 4, y + 4, p.status === "installed" ? "good" : p.status === "returned" ? "warn" : "grey", 100); y += 22;
        flow(`Quantity: ${qtyText}`, cols[0] + 8, CW - 26, 9.5, C.text, true);
        flow(p.name, cols[0] + 8, CW - 26, 9.5);
        ensure(4); doc.moveTo(M + 10, y).lineTo(M + CW, y).strokeColor(C.line).stroke(); y += 4;
        continue;
      }
      txt(p.name, cols[0] + 8, y + 6, nameW, 9.5);
      txt(qtyText, cols[1], y + 6, 100, 9.5, C.text, false, "center");
      pill(human(p.status), cols[2] + 4, y + 4, p.status === "installed" ? "good" : p.status === "returned" ? "warn" : "grey", 100);
      y += rh; doc.moveTo(M + 10, y).lineTo(M + CW, y).strokeColor(C.line).stroke();
    }
    y += 6;
  }
  txt("Records the parts used during the work. Charges, if any, appear on the separate invoice.", M + 10, y, CW - 10, 7.5, C.mute); y += 12;

  // ── Inspection ──
  if (body.visibility?.inspections !== false && body.inspections.length) {
  section("Inspection Results", 80);
  {
    const per = 4, gap = 8, cw = (CW - 10 - gap * (per - 1)) / per;
    const CARD_MAX = 150; // compact card height budget
    const details: { name: string; reading: string; comments: string }[] = [];
    const reading = (x: typeof body.inspections[number]) => x.reading !== null ? `${num(x.reading)} ${x.unit}`.trim() : "";
    const inline = (x: typeof body.inspections[number]) => {
      const nh = h(x.name, cw - 16, 9.5, true), rd = reading(x);
      const rh2 = rd ? h(rd, cw - 16, 8.5) + 2 : 0, ch = x.comments ? h(x.comments, cw - 16, 7.5) + 2 : 0;
      const fits = 16 + nh + 22 + rh2 + ch <= CARD_MAX;
      const fitsNoComments = 16 + nh + 22 + rh2 + 12 <= CARD_MAX;
      return { name: fits || fitsNoComments, reading: fits || fitsNoComments, comments: fits };
    };
    for (let i = 0; i < body.inspections.length; i += per) {
      const row = body.inspections.slice(i, i + per);
      const plan = row.map(x => {
        const ok = inline(x);
        if (!ok.comments && (x.comments || !ok.name)) details.push({ name: x.name, reading: ok.reading ? "" : reading(x), comments: x.comments });
        const cardName = ok.name ? x.name : `${x.name.replace(/\s+/g, " ").slice(0, 40)}…`;
        const cardReading = ok.reading ? reading(x) : (reading(x) ? "See details" : "");
        const cardComments = ok.comments ? x.comments : (x.comments ? "See details below" : "");
        return { x, cardName, cardReading, cardComments };
      });
      const heights = plan.map(({ cardName, cardReading, cardComments }) =>
        16 + h(cardName, cw - 16, 9.5, true) + 22 + (cardReading ? h(cardReading, cw - 16, 8.5) + 2 : 0) + (cardComments ? h(cardComments, cw - 16, 7.5) + 2 : 0));
      const rh = Math.max(64, ...heights);
      ensure(rh + gap);
      plan.forEach(({ x, cardName, cardReading, cardComments }, j) => {
        const x0 = M + 10 + j * (cw + gap);
        doc.roundedRect(x0, y, cw, rh, 6).fillAndStroke("#ffffff", C.line);
        let iy = y + 9;
        txt(cardName, x0 + 8, iy, cw - 16, 9.5, C.ink, true, "center"); iy += h(cardName, cw - 16, 9.5, true) + 5;
        const k = x.status === "good" ? "good" : x.status === "attention" ? "warn" : x.status === "critical" ? "bad" : "grey";
        const lab = x.status === "attention" ? "Attention" : x.status === "not_applicable" ? "N/A" : human(x.status);
        doc.font(F_BOLD).fontSize(8); const pw = Math.min(cw - 16, doc.widthOfString(lab) + 22);
        pill(lab, x0 + (cw - pw) / 2, iy, k, pw); iy += 20;
        if (cardReading) { txt(cardReading, x0 + 8, iy, cw - 16, 8.5, C.text, true, "center"); iy += h(cardReading, cw - 16, 8.5) + 2; }
        if (cardComments) txt(cardComments, x0 + 8, iy, cw - 16, 7.5, C.mute, false, "center");
      });
      y += rh + gap;
    }
    if (details.length) {
      ensure(40); txt("Inspection details", M + 10, y, CW - 10, 10, C.ink, true); y += 16;
      for (const d of details) {
        flow(d.name, M + 10, CW - 10, 9.5, C.ink, true);
        if (d.reading) flow(`Reading: ${d.reading}`, M + 10, CW - 10, 9, C.text);
        if (d.comments) flow(d.comments, M + 10, CW - 10, 9, C.text);
        y += 4;
      }
    }
  }

  // ── Findings ──
  }
  if (body.visibility?.findings !== false) {
  section("Additional Findings");
  if (!body.findings.length) { txt("No additional findings.", M + 10, y, CW, 9.5, C.mute); y += 16; }
  for (const f of body.findings) {
    const k = f.severity === "critical" ? "bad" : f.severity === "attention" ? "warn" : "info";
    const [fg, bg] = tone(k), tw = CW - 40;
    const rec = f.recommendation ? `Recommendation: ${f.recommendation}` : "";
    const rh = 30 + h(f.description, tw, 9.5) + (rec ? h(rec, tw, 9) + 3 : 0);
    if (rh > LONG) {
      ensure(30); doc.rect(M + 10, y, 3, 22).fill(fg);
      const pw0 = pill(human(f.severity), M + 22, y + 4, k);
      pill(f.timing === "immediate" ? "Immediate action required" : "Can wait until next service", M + 26 + pw0, y + 4, f.timing === "immediate" ? "bad" : "grey"); y += 26;
      flow(f.description, M + 22, tw, 9.5, C.text);
      if (rec) flow(rec, M + 22, tw, 9, C.ink, true);
      ensure(6); doc.moveTo(M + 10, y + 2).lineTo(M + CW, y + 2).strokeColor(C.line).stroke(); y += 8;
      continue;
    }
    ensure(rh + 4);
    doc.roundedRect(M + 10, y, CW - 10, rh, 5).fill(bg);
    doc.rect(M + 10, y, 3, rh).fill(fg);
    let p = pill(human(f.severity), M + 22, y + 6, k);
    pill(f.timing === "immediate" ? "Immediate action required" : "Can wait until next service", M + 26 + p, y + 6, f.timing === "immediate" ? "bad" : "grey");
    txt(f.description, M + 22, y + 26, tw, 9.5, C.text);
    if (rec) txt(rec, M + 22, y + 28 + h(f.description, tw, 9.5), tw, 9, C.ink, true);
    y += rh + 4; p = 0;
  }

  // ── Photos ──
  }
  const photos = body.visibility?.photos === false ? [] : body.photos.filter(p => images[p.asset_id]);
  if (photos.length) {
    section("Before and After Photos", 170);
    const order = { before: 0, after: 1, evidence: 2 } as const;
    const sorted = [...photos].sort((a, b) => order[a.label] - order[b.label]);
    const refName = (id: string | null) => { if (!id) return ""; const t = body.tasks.find(x => x.id === id); if (t) return `Task: ${t.description}`; const f = body.visibility?.findings === false ? undefined : body.findings.find(x => x.id === id); return f ? `Finding: ${f.description}` : ""; };
    const gap = 12, pw = (CW - 10 - gap) / 2, ih = 150;
    for (let i = 0; i < sorted.length; i += 2) {
      const row = sorted.slice(i, i + 2);
      const capH = (p: typeof row[number]) => [p.caption && h(p.caption, pw, 9, true), p.annotation && h(p.annotation, pw, 8), refName(p.related_id) && h(refName(p.related_id), pw, 7.5)].reduce<number>((s, v) => s + (v ? v + 2 : 0), 0);
      const CAP_MAX = 220;
      const longRow = row.some(p => capH(p) > CAP_MAX);
      const rh = ih + 8 + (longRow ? 14 : Math.max(...row.map(capH)));
      ensure(rh + 10);
      row.forEach((p, j) => {
        const x0 = M + 10 + j * (pw + gap);
        doc.save(); doc.roundedRect(x0, y, pw, ih, 6).clip();
        doc.rect(x0, y, pw, ih).fill(C.soft);
        try { doc.image(images[p.asset_id], x0, y, { cover: [pw, ih], align: "center", valign: "center" }); } catch { txt("Image unavailable", x0, y + ih / 2 - 5, pw, 9, C.mute, false, "center"); }
        doc.restore();
        doc.font(F_BOLD).fontSize(8.5); const lw2 = doc.widthOfString(human(p.label)) + 14;
        doc.roundedRect(x0 + 8, y + 8, lw2, 16, 4).fillOpacity(0.92).fill("#ffffff").fillOpacity(1);
        txt(human(p.label), x0 + 15, y + 12.5, lw2, 8.5, C.ink, true);
        let cy = y + ih + 6;
        if (longRow) { txt(`Photo ${i + j + 1} — details below`, x0, cy, pw, 8, C.mute); return; }
        if (p.caption) { txt(p.caption, x0, cy, pw, 9, C.ink, true); cy += h(p.caption, pw, 9, true) + 2; }
        if (p.annotation) { txt(p.annotation, x0, cy, pw, 8, C.text); cy += h(p.annotation, pw, 8) + 2; }
        const r = refName(p.related_id); if (r) txt(r, x0, cy, pw, 7.5, C.mute);
      });
      y += rh + 10;
      if (longRow) row.forEach((p, j) => {
        flow(`Photo ${i + j + 1} (${human(p.label)})`, M + 10, CW - 10, 9, C.ink, true);
        if (p.caption) flow(p.caption, M + 10, CW - 10, 9, C.ink, true);
        if (p.annotation) flow(p.annotation, M + 10, CW - 10, 8.5, C.text);
        const r = refName(p.related_id); if (r) flow(r, M + 10, CW - 10, 8, C.mute);
        y += 6;
      });
    }
  }

  // ── Comments ──
  if (body.visibility?.comments !== false) {
  const comments = body.comments;
  section("Work Summary");
  const paras = (comments || "No comments recorded.").split(/\n+/);
  for (const para of paras) {
    const ph = h(para, CW - 34, 9.5);
    if (ph + 18 > BOTTOM - M) {
      // very long paragraph: let pdfkit flow it across pages
      ensure(30); doc.font(F_REG).fontSize(9.5).fillColor(C.text).text(fix(para), M + 22, y, { width: CW - 34, lineGap: 1 }); y = doc.y + 6; continue;
    }
    ensure(ph + 14);
    doc.roundedRect(M + 10, y, CW - 10, ph + 12, 5).fillAndStroke(C.page, C.line);
    txt(para, M + 22, y + 6, CW - 34, 9.5); y += ph + 16;
  }
  }
  y += 12; ensure(40);
  doc.moveTo(M + 10, y + 22).lineTo(M + 200, y + 22).strokeColor(C.mute).stroke();
  txt(context.technician_name || "Technician", M + 10, y + 26, 190, 8.5, C.mute);

  // ── Footer on every page ──
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0;
    doc.moveTo(M, A4.h - 34).lineTo(A4.w - M, A4.h - 34).strokeColor(C.line).stroke();
    doc.font(F_REG).fontSize(7.5).fillColor(C.mute)
      .text(`${context.workshop_name || "CEEDA"} · Job ${context.job_ref} · Completion report v${report.version}`, M, A4.h - 28, { width: CW / 2, lineBreak: false });
    doc.text(`Page ${i - range.start + 1} of ${range.count}`, M + CW / 2, A4.h - 28, { width: CW / 2, align: "right", lineBreak: false });
    drawPoweredByCeeda(doc, M, A4.h - 14);
  }
  doc.end();
  return done;
}
