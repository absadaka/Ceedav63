// Converts generated photos to blog WebP assets and renders the 8-stage diagram.
// Usage (from artifacts/web-app): node blog/scripts/build-article-images.mjs [--diagram-only]
import sharp from "sharp";
import path from "node:path";
import { mkdir, access } from "node:fs/promises";

const OUT = path.resolve("public/images/blog");
const SRC = path.resolve("../../attached_assets/generated_images");
await mkdir(OUT, { recursive: true });

const photos = [
  { in: "workflow-hero.jpg", out: "auto-repair-shop-workflow-hero.webp", w: 1600, h: 800 },
  { in: "workflow-hero.jpg", out: "auto-repair-shop-workflow-og.webp", w: 1200, h: 630 },
  { in: "workflow-checkin.jpg", out: "vehicle-check-in-photos-garage.webp", w: 1200, h: 800 },
  { in: "workflow-invoice.jpg", out: "finished-car-waiting-invoice.webp", w: 1200, h: 800 },
];

if (!process.argv.includes("--diagram-only")) {
  for (const p of photos) {
    const file = path.join(SRC, p.in);
    await access(file);
    await sharp(file).resize(p.w, p.h, { fit: "cover", position: "attention" }).webp({ quality: 78 }).toFile(path.join(OUT, p.out));
    console.log("wrote", p.out, p.w + "x" + p.h);
  }
}

const stages = ["New", "Checked-in", "Inspection", "Estimation", "Work Started", "Work Done", "Invoiced", "Delivered"];
const leaksAfter = new Set([2, 5, 6]);
const W = 1600, H = 900, boxW = 168, boxH = 120, gap = 24, x0 = (W - (8 * boxW + 7 * gap)) / 2, y = 380;
let g = "";
stages.forEach((s, i) => {
  const x = x0 + i * (boxW + gap);
  const words = s.split(" ");
  g += `<rect x="${x}" y="${y}" width="${boxW}" height="${boxH}" rx="16" fill="#161aff"/>`;
  g += `<text x="${x + boxW / 2}" y="${y + 34}" font-size="18" fill="#c9cbff" text-anchor="middle" font-weight="700">${i + 1}</text>`;
  words.forEach((w, k) => {
    g += `<text x="${x + boxW / 2}" y="${y + (words.length === 1 ? 76 : 68 + k * 28)}" font-size="24" fill="#ffffff" text-anchor="middle" font-weight="700">${w}</text>`;
  });
  if (i < 7) {
    const cx = x + boxW + gap / 2;
    g += `<text x="${cx}" y="${y + 74}" font-size="26" fill="#161aff" text-anchor="middle" font-weight="700">»</text>`;
    if (leaksAfter.has(i)) g += `<circle cx="${cx}" cy="${y - 26}" r="11" fill="#e5313b"/><line x1="${cx}" y1="${y - 14}" x2="${cx}" y2="${y - 2}" stroke="#e5313b" stroke-width="3"/>`;
  }
});
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Inter, DejaVu Sans, Arial, sans-serif">
<rect width="${W}" height="${H}" fill="#ffffff"/>
<text x="${W / 2}" y="190" font-size="22" fill="#161aff" text-anchor="middle" font-weight="700" letter-spacing="3">CEEDA »  THE 8-STAGE SERVICE JOB FLOW</text>
<text x="${W / 2}" y="260" font-size="48" fill="#222939" text-anchor="middle" font-weight="700">Every car. Every job. Eight stages.</text>
${g}
<circle cx="${W / 2 - 300}" cy="640" r="11" fill="#e5313b"/>
<text x="${W / 2 - 278}" y="648" font-size="24" fill="#60739f">Leak gaps: Inspection » Estimation, Work Done » Invoiced, Invoiced » Delivered</text>
<text x="${W / 2}" y="800" font-size="26" fill="#222939" text-anchor="middle" font-weight="700">ceeda<tspan fill="#161aff">»</tspan></text>
</svg>`;
await sharp(Buffer.from(svg)).webp({ quality: 90 }).toFile(path.join(OUT, "8-stage-service-job-flow-diagram.webp"));
console.log("wrote 8-stage-service-job-flow-diagram.webp 1600x900");
