import { describe, expect, it, vi } from "vitest";
import { writeFileSync } from "node:fs";
import sharp from "sharp";
import { invoiceAttachment, type InvoiceAttachmentInput } from "./invoiceAttachment";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderCompletionReportPdf } from "./completionReportPdf";
vi.mock("./reportCarLogo", () => ({ reportCarLogo: async () => null }));

const fixture: InvoiceAttachmentInput = {
  shop: { name: "Example Workshop", address: "Dubai, UAE", phone: "+971 00 000 0000", vatNumber: "100000000000000" },
  ref: "INV-TEST-1", status: "paid", date: "2026-11-15", customer: { name: "Example Customer" },
  vehicle: "BMW X5 · TEST 123", vehicleDetails: { description: "BMW X5 2023", plate: "TEST 123", vin: "TESTVIN123" }, currency: "AED",
  lines: [{ description: "Oil change", type: "service", qty: "1", unit_price: "200", line_total: "200" }],
  subtotal: "200", discount: "0", taxRate: "5", taxAmount: "10", total: "210", advance: "50", paid: "160",
  report: {
    report: { status: "approved", version: 1, approved_at: "2026-11-15" },
    context: { job_ref: "JC-TEST-1", vehicle: "BMW X5", vehicle_make: "BMW", vin: "TESTVIN123", plate: "TEST 123", customer_name: "Example Customer", technician_name: "Example Technician", workshop_name: "Example Workshop" },
    body: {
      tasks: [{ id: "task", description: "Engine oil replaced", status: "completed", reason: "" }],
      parts: [{ id: "part", name: "Engine oil 5W-30", quantity: 6, unit: "L", status: "installed" }],
      inspections: [{ id: "inspection", name: "Brakes", status: "attention", reading: null, unit: "", comments: "Front pads approximately 20% remaining." }],
      findings: [{ id: "finding", severity: "attention", description: "Front brake pads worn", recommendation: "Replace next service", timing: "next_service" }],
      photos: [], comments: "Oil service completed. Road test passed.",
    },
    images: {},
  },
};
const pages = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type \/Page\b/g) || []).length;
describe("invoice email PDF", () => {
  it("prints the preparer's name and customer email without staff login addresses", async () => {
    const pdf = await invoiceAttachment({ ...fixture, report: undefined,
      shop: { ...fixture.shop, email: null }, preparedByName: "Example Owner",
      customer: { name: "Example Customer", email: "customer@example.invalid" } });
    const dir = mkdtempSync(join(tmpdir(), "invoice-privacy-"));
    try {
      const path = join(dir, "invoice.pdf");
      writeFileSync(path, pdf);
      const text = execFileSync("pdftotext", [path, "-"], { encoding: "utf8" });
      expect(text).toContain("Prepared by: Example Owner");
      expect(text).toContain("customer@example.invalid");
      expect(text).not.toContain("owner@example.invalid");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("omits all four unchecked sections in combined and standalone PDFs", async () => {
    const report = { ...fixture.report!, body: { ...fixture.report!.body, visibility: { inspections:false, findings:false, photos:false, comments:false } } };
    const pdf = await invoiceAttachment({...fixture,report});
    expect(pages(pdf)).toBe(2);
    const standalone = await renderCompletionReportPdf(report);
    expect(pages(standalone)).toBe(1);
    if (process.env.WRITE_INVOICE_SAMPLE === "1") {
      writeFileSync("/tmp/ceeda-hidden-sections.pdf",pdf);
      writeFileSync("/tmp/ceeda-hidden-standalone.pdf",standalone);
    }
    expect(report.body.comments).toBe(fixture.report!.body.comments);
  });
  it("creates a single PDF with invoice page 1 and approved report page 2", async () => {
    const pdf = await invoiceAttachment(fixture);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(pages(pdf)).toBe(2);
    if (process.env.WRITE_INVOICE_SAMPLE === "1") writeFileSync("/tmp/ceeda-invoice-email-sample.pdf", pdf);
  });
  it("renders reports whose inspection checks were never filled in", async () => {
    const untouched = ["Engine condition","Battery","Brake pads","Tyres","Coolant level","Suspension","Lights","AC system"]
      .map(name => ({ id: name, name, status: "not_inspected" as const, reading: null, unit: "", comments: "" }));
    const report = { ...fixture.report!, body: { ...fixture.report!.body, inspections: untouched } };
    expect(pages(await invoiceAttachment({ ...fixture, report }))).toBe(2);
    expect(pages(await renderCompletionReportPdf(report))).toBe(1);
  });
  it("creates invoice only when no approved report exists", async () => {
    expect(pages(await invoiceAttachment({ ...fixture, report: undefined }))).toBe(1);
  });
  it("paginates long invoices before the approved report", async () => {
    const pdf = await invoiceAttachment({ ...fixture, lines: Array.from({ length: 100 }, () => fixture.lines[0]) });
    expect(pages(pdf)).toBeGreaterThan(3);
  });
  it("paginates long notes without removing them or requiring a report", async () => {
    const pdf = await invoiceAttachment({ ...fixture, report: undefined, notes: "Inspection findings and work performed.\n".repeat(100) });
    expect(pages(pdf)).toBeGreaterThan(1);
  });
  it("splits a description taller than an entire page", async () => {
    const pdf = await invoiceAttachment({ ...fixture, lines: [{ ...fixture.lines[0], description: "Detailed service description ".repeat(1000) }] });
    expect(pages(pdf)).toBeGreaterThan(3);
  });
  it("embeds the saved shop logo in the combined PDF", async () => {
    const logo = await sharp({ create: { width: 180, height: 60, channels: 3, background: "#161aff" } }).png().toBuffer();
    const pdf = await invoiceAttachment({ ...fixture, shop: { ...fixture.shop, logoUrl: `data:image/png;base64,${logo.toString("base64")}` } });
    expect(pages(pdf)).toBe(2);
    expect(pdf.toString("latin1")).toContain("/Subtype /Image");
  });
  it("does not fetch an arbitrary external shop logo URL", async () => {
    await expect(invoiceAttachment({ ...fixture, shop: { ...fixture.shop, logoUrl: "http://127.0.0.1/logo.png" } })).rejects.toThrow("uploaded in workshop settings");
  });
  it("embeds report photos in page 2 without creating extra attachments or pages", async () => {
    const image = await sharp({ create: { width: 240, height: 160, channels: 3, background: "#64748b" } }).jpeg().toBuffer();
    const pdf = await invoiceAttachment({ ...fixture, report: { ...fixture.report!,
      body: { ...fixture.report!.body, photos: [{ id: "photo", asset_id: "evidence", label: "after", caption: "After service", annotation: "", related_id: null }] },
      images: { evidence: image },
    } });
    expect(pages(pdf)).toBe(2);
    expect(pdf.toString("latin1")).toContain("/Subtype /Image");
  });
  it("rejects draft details rather than exposing them", async () => {
    await expect(invoiceAttachment({ ...fixture, report: { ...fixture.report!, report: { status: "draft", version: 2 } } })).rejects.toThrow("Only approved");
  });
  it("uses workshop branding in standalone report headers", async () => {
    const logo = await sharp({ create: { width: 180, height: 60, channels: 3, background: "#161aff" } }).png().toBuffer();
    const pdf = await renderCompletionReportPdf({
      ...fixture.report!, shop: { name: fixture.shop.name, logoUrl: `data:image/png;base64,${logo.toString("base64")}` },
    });
    expect(pdf.toString("latin1")).toContain("/Subtype /Image");
    expect(pages(pdf)).toBe(1);
    if (process.env.WRITE_INVOICE_SAMPLE === "1") writeFileSync("/tmp/ceeda-branded-report.pdf", pdf);
  });
  it("fails explicitly rather than truncating a long report or adding extra pages", async () => {
    await expect(invoiceAttachment({ ...fixture, report: { ...fixture.report!, body: { ...fixture.report!.body, comments: "Long report details. ".repeat(2000) } } })).rejects.toThrow("too much content");
  });
  it("fails rather than sending a report with missing evidence", async () => {
    await expect(invoiceAttachment({ ...fixture, report: { ...fixture.report!, body: { ...fixture.report!.body, photos: [{ id: "photo", asset_id: "missing", label: "after", caption: "Evidence", annotation: "", related_id: null }] } } })).rejects.toThrow("photo could not be loaded");
  });
});
