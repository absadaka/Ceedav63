import { describe, expect, it, vi } from "vitest";
vi.mock("./email.js", () => ({ baseTemplate: (_shop: string, html: string) => html }));
import { quotationApprovalPrompt } from "./quotationApprovalPrompt.js";

const input = {
  shopName: "Example Workshop", reference: "QT-42", action: "approve" as const,
  currency: "AED", subtotal: "300", discount: "20", taxAmount: "14", total: "294",
  items: [
    { description: "Brake pads <front>", qty: "2", unit_price: "100", line_total: "200" },
    { description: "Fitting & checks", qty: "1", unit_price: "100", line_total: "100" },
  ],
};

describe("customer quotation confirmation", () => {
  it("lists every item with quantity and prices before the confirmation button", () => {
    const html = quotationApprovalPrompt(input);
    expect(html).toContain("Brake pads &lt;front&gt;");
    expect(html).toContain("Fitting &amp; checks");
    expect(html).toContain("Qty: 2 &times; AED 100.00");
    expect(html).toContain("Item total: <strong>AED 200.00</strong>");
    for (const amount of ["300", "20", "14", "294"]) expect(html).toContain(`AED ${amount}.00`);
    expect(html.indexOf("Fitting &amp; checks")).toBeLessThan(html.indexOf('<form method="post">'));
    expect(html).toContain("Approve quotation");
    expect(html).not.toContain("<script");
  });

  it("preserves re-approval changes and explicit rejection confirmation", () => {
    const html = quotationApprovalPrompt({ ...input, action: "reject", changes: ["Added <repair>"] });
    expect(html).toContain("Added &lt;repair&gt;");
    expect(html).toContain("Quotation items");
    expect(html).toContain("Reject quotation");
    expect(html).toContain('<form method="post">');
  });

  it("handles an empty quotation without inventing line items", () => {
    expect(quotationApprovalPrompt({ ...input, items: [] })).toContain("No items listed.");
  });
});
