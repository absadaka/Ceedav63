import { describe, expect, it, vi } from "vitest";
vi.mock("./email.js", () => ({ baseTemplate: (shop:string,html:string)=>shop+html }));
import { WHATSAPP_TEMPLATE_BODIES, buildCustomerWhatsApp, type WhatsAppCustomerEvent } from "./customerWhatsAppTemplates.js";
import { quotationApprovalPrompt } from "./quotationApprovalPrompt.js";
const details = { clientName:"Demo",shopName:"Example Workshop",reference:"DEMO-001",
  scheduledAt:"2099-10-06T06:00:00Z",previousScheduledAt:"2099-10-05T06:00:00Z",
  total:"120",balance:"90",currency:"AED",approveUrl:"https://example.invalid/approve",
  rejectUrl:"https://example.invalid/reject",paymentUrl:"https://example.invalid/pay" };
describe("WhatsApp customer messages", () => {
  it.each(Object.keys(WHATSAPP_TEMPLATE_BODIES) as WhatsAppCustomerEvent[])("matches named template variables for %s",event=>{
    const message=buildCustomerWhatsApp(event,details);
    const names=[...WHATSAPP_TEMPLATE_BODIES[event].matchAll(/\{\{([a-z0-9_]+)\}\}/g)].map(m=>m[1]);
    expect(names).toHaveLength(message.template.parameters.length);
    expect(names).toEqual(message.template.parameterNames);
    expect(new Set(names).size).toBe(names.length);
    expect(message.body).not.toContain("{{");
    expect(message.body).toContain(details.shopName);
  });
  it("includes signed approval/rejection links only in quotations",()=>{
    expect(buildCustomerWhatsApp("quote",details).body).toContain(details.approveUrl);
    expect(buildCustomerWhatsApp("quote",details).body).toContain(details.rejectUrl);
    const invoice=buildCustomerWhatsApp("invoice",details).body;
    expect(invoice).toContain(details.paymentUrl);
    expect(invoice).toContain("90.00 AED");
    expect(invoice).not.toContain("Approve");
  });
  it("requires a separate confirmation POST so link previews cannot approve a quotation",()=>{
    const page=quotationApprovalPrompt({shopName:"Example & Sons",reference:"<DEMO>",action:"approve"});
    expect(page).toContain('<form method="post">');
    expect(page).toContain("Approve quotation");
    expect(page).toContain("&lt;DEMO&gt;");
    expect(page).toContain("Example &amp; Sons");
  });
});