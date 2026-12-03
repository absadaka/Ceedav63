/** CEEDA wordmark and attribution, kept subordinate to the workshop branding. */
export function drawPoweredByCeeda(doc: PDFKit.PDFDocument, x: number, y: number, boldFont = "Body-Bold") {
  const bottom = doc.page.margins.bottom;
  doc.page.margins.bottom = 0; // Footer is outside the content area; never create a new page.
  doc.font("Body").fontSize(7).fillColor("#64748b")
    .text("Powered by ceeda", x, y + 2, { width: 80, lineBreak: false });
  doc.font(boldFont).fontSize(12).fillColor("#222939")
    .text("ceeda", x + 80, y - 2, { width: 45, lineBreak: false });
  const wordWidth = doc.widthOfString("ceeda");
  doc.fillColor("#161aff").text("»", x + 80 + wordWidth, y - 2, { width: 18, lineBreak: false });
  doc.page.margins.bottom = bottom;
}
