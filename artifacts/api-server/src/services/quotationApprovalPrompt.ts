import { baseTemplate } from "./email.js";
import { escapeEmailText } from "./customerEmailTemplates.js";

export function quotationApprovalPrompt(input: { shopName: string; reference: string; action: "approve" | "reject"; changes?: string[] }): string {
  const verb = input.action === "approve" ? "Approve" : "Reject";
  return baseTemplate(escapeEmailText(input.shopName), `
    <h2 style="margin:0 0 16px;font-size:22px;">${verb} quotation?</h2>
    <p style="font-size:14px;line-height:1.6;">Please confirm that you want to ${verb.toLowerCase()}
      quotation <strong>${escapeEmailText(input.reference)}</strong> from ${escapeEmailText(input.shopName)}.</p>
    <p style="font-size:14px;line-height:1.6;">This decision applies to the quotation, not an invoice payment.</p>
    ${input.changes?.length ? `<h3>Changes since the previous approval</h3><ul>${input.changes.map(change => `<li>${escapeEmailText(change)}</li>`).join("")}</ul><p>Please review these changes before approving again.</p>` : ""}
    <form method="post">
      <button type="submit" style="border:0;border-radius:8px;background:#0a0a0a;color:#fff;padding:14px 20px;font:600 14px system-ui;cursor:pointer;">
        ${verb} quotation
      </button>
    </form>`);
}