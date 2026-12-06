import { baseTemplate } from "./email.js";
import { escapeEmailText } from "./customerEmailTemplates.js";

type ApprovalItem = { description: string; qty: string; unit_price: string; line_total: string };

export function quotationApprovalPrompt(input: {
  shopName: string; reference: string; action: "approve" | "reject"; changes?: string[];
  items?: ApprovalItem[]; currency?: string;
  subtotal?: string | null; discount?: string | null; taxAmount?: string | null; total?: string | null;
}): string {
  const verb = input.action === "approve" ? "Approve" : "Reject";
  const money = (value: string | null | undefined) =>
    `${escapeEmailText(input.currency ?? "AED")} ${Number(value ?? "0").toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const items = input.items ? `
    <section aria-label="Quotation items" style="margin:24px 0;padding:16px;border:1px solid #e4e4e7;border-radius:8px;">
      <h3 style="margin:0 0 8px;font-size:18px;">Quotation items</h3>
      ${input.items.length ? input.items.map(item => `
        <div style="padding:12px 0;border-bottom:1px solid #e4e4e7;overflow-wrap:anywhere;">
          <p style="margin:0 0 6px;font-size:15px;font-weight:600;">${escapeEmailText(item.description)}</p>
          <p style="margin:0;font-size:14px;line-height:1.6;">Qty: ${escapeEmailText(item.qty)} &times; ${money(item.unit_price)}</p>
          <p style="margin:4px 0 0;font-size:15px;">Item total: <strong>${money(item.line_total)}</strong></p>
        </div>`).join("") : `<p>No items listed.</p>`}
      <table role="presentation" width="100%" style="margin-top:12px;font-size:14px;line-height:1.8;">
        <tr><td>Subtotal</td><td align="right">${money(input.subtotal)}</td></tr>
        <tr><td>Discount</td><td align="right">${money(input.discount)}</td></tr>
        <tr><td>Tax</td><td align="right">${money(input.taxAmount)}</td></tr>
        <tr style="font-size:17px;font-weight:700;"><td>Total</td><td align="right">${money(input.total)}</td></tr>
      </table>
    </section>` : "";
  return baseTemplate(escapeEmailText(input.shopName), `
    <h2 style="margin:0 0 16px;font-size:22px;">${verb} quotation?</h2>
    <p style="font-size:14px;line-height:1.6;">Please confirm that you want to ${verb.toLowerCase()}
      quotation <strong>${escapeEmailText(input.reference)}</strong> from ${escapeEmailText(input.shopName)}.</p>
    <p style="font-size:14px;line-height:1.6;">This decision applies to the quotation, not an invoice payment.</p>
    ${input.changes?.length ? `<h3>Changes since the previous approval</h3><ul>${input.changes.map(change => `<li>${escapeEmailText(change)}</li>`).join("")}</ul><p>Please review these changes before approving again.</p>` : ""}
    ${items}
    <form method="post">
      <button type="submit" style="border:0;border-radius:8px;background:#0a0a0a;color:#fff;padding:14px 20px;font:600 14px system-ui;cursor:pointer;">
        ${verb} quotation
      </button>
    </form>`).replace("</head>", `<style>
      table[width="600"] { width:100%; max-width:600px; }
      @media (max-width:480px) {
        body > table { padding:16px 8px !important; }
        table[width="600"] > tbody > tr > td { padding:20px 16px !important; }
      }
    </style></head>`);
}