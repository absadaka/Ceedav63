import { describe, expect, it } from "vitest";
import { quotationEmailHtml } from "./email";

const common = {
  shopName: "Preview Workshop", quoteRef: "QT-TEST", clientName: "Customer",
  total: "150", currency: "AED",
  lineItems: [{ description: "Inspection", type: "labour", qty: "1", unit_price: "150", discount: "0", line_total: "150" }],
};

describe("quotation inspection summary email", () => {
  it("highlights findings above items in a larger non-italic box without duplication", () => {
    const html = quotationEmailHtml({
      ...common, notes: "Please call before repairs.\n\nInspection summary:\nBrake pads worn.\nReplace front pads.",
    });
    expect(html).toContain(">Inspection Summary</h3>");
    expect(html).toContain("font-size:16px;line-height:1.6;font-weight:400;font-style:normal");
    expect(html).toContain("border:1px solid #bfdbfe");
    expect(html).toContain("Brake pads worn.<br />Replace front pads.");
    expect(html.indexOf(">Inspection Summary</h3>")).toBeLessThan(html.indexOf(">Items</h3>"));
    expect(html.match(/Brake pads worn\./g)).toHaveLength(1);
    expect(html).toContain("Note: Please call before repairs.");
    expect(html).not.toContain("font-style:italic");
  });

  it("escapes customer-entered text and handles Windows line endings", () => {
    const html = quotationEmailHtml({
      ...common, notes: "Call <owner>\r\n\r\nInspection summary:\r\nCheck <brakes> & hoses.\r\n<script>alert(1)</script>",
    });
    expect(html).toContain("Call &lt;owner&gt;");
    expect(html).toContain("Check &lt;brakes&gt; &amp; hoses.<br />&lt;script&gt;");
    expect(html).not.toContain("<script>");
  });

  it.each([undefined, "", "   ", "Inspection summary:\n"])("omits an empty summary box for %j", notes => {
    expect(quotationEmailHtml({ ...common, notes })).not.toContain(">Inspection Summary</h3>");
  });

  it("preserves ordinary notes without relabelling them as inspection findings", () => {
    const html = quotationEmailHtml({ ...common, notes: "Offer valid for seven days." });
    expect(html).toContain("Note: Offer valid for seven days.");
    expect(html).not.toContain(">Inspection Summary</h3>");
  });
});
