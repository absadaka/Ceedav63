import type { InvoiceAttachmentInput } from "./invoiceAttachment";

/** Reference invoice structure, with the same branded header as the report. */
export function drawInvoicePage(doc: PDFKit.PDFDocument, input: InvoiceAttachmentInput, logo: Buffer | null) {
  const x = 26, w = 543, blue = "#161aff", ink = "#101828", muted = "#667085", line = "#e0e5ee";
  const money = (value: string | number) => Number(value).toFixed(2);
  const date = (value: string | Date) => new Date(value).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Dubai" });
  const measure = (value: string, width: number, size: number, bold = false) => {
    doc.font(bold ? "Bold" : "Body").fontSize(size);
    return doc.heightOfString(value || " ", { width, lineGap: 1 });
  };
  const text = (value: string, xx: number, y: number, width: number, size = 9, bold = false, color = ink, align: "left" | "right" = "left") => {
    doc.font(bold ? "Bold" : "Body").fontSize(size).fillColor(color).text(value, xx, y, { width, lineGap: 1, align });
    return doc.y;
  };
  const trn = input.shop.vatNumber?.replace(/^TRN[:\s]*/i, "") || "";
  const contacts = [input.shop.address, [input.shop.phone, input.shop.email].filter(Boolean).join(" · "), trn ? `TRN: ${trn}` : ""].filter(Boolean).join("\n");
  const customer = [input.customer.name || "Customer", input.customer.phone, input.customer.email].filter(Boolean).join("\n");
  const vehicle = input.vehicleDetails
    ? [input.vehicleDetails.description, input.vehicleDetails.plate ? `Plate: ${input.vehicleDetails.plate}` : "", input.vehicleDetails.vin ? `VIN: ${input.vehicleDetails.vin}` : ""].filter(Boolean).join("\n")
    : input.vehicle || "";
  const details = [`Date: ${date(input.date)}`, input.dueDate ? `Due: ${date(input.dueDate)}` : "", input.preparedByName ? `Prepared by: ${input.preparedByName}` : "", vehicle].filter(Boolean).join("\n");
  const totals: [string, string, boolean?][] = [
    ["Subtotal", money(input.subtotal)],
    ...(Number(input.discount) ? [["Discount", `−${money(input.discount)}`] as [string, string]] : []),
    [`VAT (${money(input.taxRate)}%)`, money(input.taxAmount)],
    ["Total Due", `${input.currency} ${money(input.total)}`, true],
    ...(Number(input.advance) ? [["Advance Paid", `−${money(input.advance)}`] as [string, string]] : []),
    ...(Number(input.paid) ? [["Payments Received", `−${money(input.paid)}`] as [string, string]] : []),
    ["Balance Due", `${input.currency} ${money(Math.max(0, Number(input.total) - Number(input.advance) - Number(input.paid)))}`, true],
  ];
  const description = (l: InvoiceAttachmentInput["lines"][number]) => l.description + (Number(l.discount) ? `\nDiscount: ${input.currency} ${money(l.discount!)}` : "");
  let size = 9;
  const contactH = Math.max(40, measure(contacts, w - 28, 8) + 20);
  const infoY = 200 + contactH;
  const infoH = () => Math.max(measure(customer, 235, size), measure(details, 235, size)) + 44;
  const rowH = (l: InvoiceAttachmentInput["lines"][number]) => Math.max(20, measure(description(l), 215, size), measure(l.type || "—", 55, size), measure(l.qty, 40, size), measure(money(l.unit_price), 65, size), measure(money(l.line_total), 77, size)) + 15;
  const finalY = () => infoY + infoH() + 16 + 31 + input.lines.reduce((sum, l) => sum + rowH(l), 0) + 16 + totals.length * 24 + (input.notes ? measure(input.notes, w - 28, size) + 45 : 0);
  while (size > 8 && finalY() > 775) size -= 0.5;

  doc.rect(0, 0, 595.28, 841.89).fill("#f5f7fb");
  if (logo) doc.image(logo, x, 26, { fit: [170, 45], valign: "center" });
  else text(input.shop.name, x, 34, 300, 19, true);
  doc.roundedRect(399, 33, 170, 27, 13).fill("#e7ebff");
  text(input.status.replaceAll("_", " ").toUpperCase(), 413, 42, 140, 8, true, blue, "right");
  doc.roundedRect(x, 87, w, 102, 10).fill("#111827");
  text(input.shop.vatNumber ? "TAX INVOICE" : "INVOICE", x + 16, 102, 340, 20, true, "#ffffff");
  text(input.shop.name, x + 16, 137, 330, 11, true, "#ffffff");
  text(input.ref, x + 16, 162, 330, 10, false, "#c9d2e4");
  text(input.currency, 477, 160, 76, 10, true, "#c9d2e4", "right");
  text(contacts, x + 14, 201, w - 28, 8, false, muted);
  doc.roundedRect(x, infoY, w, infoH(), 8).fillAndStroke("#ffffff", line);
  text("BILL TO", x + 14, infoY + 13, 235, 8, true, blue);
  text("DETAILS", 310, infoY + 13, 235, 8, true, blue);
  text(customer, x + 14, infoY + 31, 235, size);
  text(details, 310, infoY + 31, 235, size);
  let y = infoY + infoH() + 16;
  const columns = [{ title: "#", x: 36, w: 20 }, { title: "DESCRIPTION", x: 61, w: 215 }, { title: "TYPE", x: 282, w: 55 }, { title: "QTY", x: 340, w: 40 }, { title: "UNIT PRICE", x: 385, w: 65 }, { title: "TOTAL", x: 478, w: 77 }];
  const footer = () => {
    doc.moveTo(x, 789).lineTo(x + w, 789).stroke(line);
    text(`${input.shop.name}${trn ? ` · TRN ${trn}` : ""}`, x, 799, 355, 7, false, muted);
    text("Powered by ceeda", x, 812, 355, 7, false, muted);
  };
  const nextPage = () => {
    footer();
    doc.addPage();
    doc.rect(0, 0, 595.28, 841.89).fill("#f5f7fb");
    text(input.shop.name, x, 30, 350, 14, true);
    text(`${input.ref} · continued`, x, 55, w, 9, false, muted);
    y = 85;
  };
  const tableHeader = () => {
    if (y + 66 > 775) nextPage();
    doc.roundedRect(x, y, w, 28, 6).fill("#e9edf5");
    columns.forEach((c, i) => text(c.title, c.x, y + 10, c.w, 7, true, muted, i > 2 ? "right" : "left"));
    y += 31;
  };
  // Split even a single very long description/notes field without dropping characters.
  const takeText = (value: string, width: number, height: number, bold = false) => {
    if (!value || measure(value, width, size, bold) <= height) return [value, ""];
    let low = 0, high = value.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (measure(value.slice(0, mid), width, size, bold) <= height) low = mid;
      else high = mid - 1;
    }
    if (!low) throw new Error("Invoice text could not fit on a continuation page.");
    return [value.slice(0, low), value.slice(low)];
  };
  tableHeader();
  input.lines.forEach((l, index) => {
    if (y + Math.min(rowH(l), 200) > 775) { nextPage(); tableHeader(); }
    let values = [String(index + 1), description(l), l.type ? l.type[0].toUpperCase() + l.type.slice(1) : "—", l.qty, money(l.unit_price), money(l.line_total)];
    do {
      const chunks = values.map((v, i) => takeText(v, columns[i].w, 775 - y - 15, i === 5));
      const h = Math.max(20, ...chunks.map(([v], i) => v ? measure(v, columns[i].w, size, i === 5) : 0)) + 15;
      doc.rect(x, y, w, h).fill(index % 2 ? "#f0f3f9" : "#ffffff");
      columns.forEach((c, i) => text(chunks[i][0], c.x, y + 7, c.w, size, i === 5, ink, i > 2 ? "right" : "left"));
      y += h;
      doc.moveTo(x, y).lineTo(x + w, y).lineWidth(0.5).stroke(line);
      values = chunks.map(([, remaining]) => remaining);
      if (values.some(Boolean)) { nextPage(); tableHeader(); }
    } while (values.some(Boolean));
  });
  y += 16;
  if (y + totals.length * 24 > 775) nextPage();
  for (const [label, value, bold] of totals) {
    if (label === "Total Due") doc.moveTo(310, y - 5).lineTo(555, y - 5).stroke(line);
    if (label === "Balance Due") doc.roundedRect(300, y - 5, 269, 24, 5).fill("#e7ebff");
    text(label, 310, y, 120, size, bold, label === "Balance Due" ? blue : muted);
    text(value, 432, y, 123, size, bold, label === "Balance Due" ? blue : ink, "right");
    y += 24;
  }
  if (input.notes) {
    y += 8;
    let remaining = input.notes, continued = false;
    while (remaining) {
      if (y + 45 > 775) nextPage();
      text(continued ? "NOTES (CONTINUED)" : "NOTES", x + 14, y, w - 28, 8, true, blue);
      const [chunk, rest] = takeText(remaining, w - 28, 775 - y - 18);
      text(chunk, x + 14, y + 18, w - 28, size);
      remaining = rest;
      if (remaining) { nextPage(); continued = true; }
    }
  }
  footer();
}
