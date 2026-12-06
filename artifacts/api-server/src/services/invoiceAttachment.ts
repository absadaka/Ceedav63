import PDFDocument from "pdfkit";
import { loadFonts, type CompletionReportPdfInput } from "./completionReportPdf";
import { reportCarLogo } from "./reportCarLogo";
import { reportShopLogo } from "./reportShopLogo";
import { drawInvoiceReportPage } from "./invoiceReportPage";
import { drawInvoicePage } from "./invoicePage";

export interface InvoiceAttachmentInput {
  preparedByName?: string | null;
  shop: { name: string; address?: string | null; phone?: string | null; email?: string | null; vatNumber?: string | null; logoUrl?: string | null; tenantId?: string };
  ref: string;
  status: string;
  date: Date | string;
  dueDate?: Date | string | null;
  customer: { name?: string | null; email?: string | null; phone?: string | null };
  vehicle?: string;
  vehicleDetails?: { description?: string; plate?: string | null; vin?: string | null };
  currency: string;
  lines: { description: string; type?: string; qty: string; unit_price: string; line_total: string; discount?: string }[];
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

export class InvoiceAttachmentError extends Error {}

/** Paginated invoice followed by the approved report. Never silently clip content. */
export async function invoiceAttachment(input: InvoiceAttachmentInput): Promise<Buffer> {
  const { report } = input;
  if (report && report.report.status !== "approved") throw new Error("Only approved completion reports can be attached.");
  const fonts = loadFonts();
  const shopLogo = await reportShopLogo(input.shop.logoUrl, input.shop.tenantId);
  const doc = new PDFDocument({ size: "A4", bufferPages: true, margins: { top: 26, bottom: 18, left: 26, right: 26 }, compress: false });
  doc.registerFont("Body", fonts.regular).registerFont("Bold", fonts.bold);
  const chunks: Buffer[] = [];
  doc.on("data", chunk => chunks.push(chunk));
  const output = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  try { drawInvoicePage(doc, input, shopLogo); }
  catch (error) { throw new InvoiceAttachmentError(error instanceof Error ? error.message : "Invoice PDF could not be generated."); }
  if (report) {
    const { body, context } = report;
    const logo = await reportCarLogo(context.vehicle_make || context.vehicle?.split(" ")[0] || "");
    doc.addPage();
    try {
      drawInvoiceReportPage(doc, report, input.shop.name, shopLogo, logo);
    } catch (error) {
      throw new InvoiceAttachmentError(error instanceof Error ? error.message : "Report PDF could not be generated.");
    }
  }
  const range = doc.bufferedPageRange();
  for (let page = range.start; page < range.start + range.count; page++) {
    doc.switchToPage(page);
    doc.font("Body").fontSize(7).fillColor("#667085").text(
      `${input.ref} · Page ${page + 1} of ${range.count}`, 390, 809,
      { width: 179, align: "right", lineBreak: false },
    );
  }
  doc.end();
  return output;
}
