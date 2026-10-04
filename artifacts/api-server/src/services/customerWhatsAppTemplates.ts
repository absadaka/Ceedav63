import { appointmentTime, type CustomerEmailEvent } from "./customerEmailTemplates.js";

export type WhatsAppCustomerEvent = CustomerEmailEvent | "booking_confirmation" | "quote" | "invoice";
export interface WhatsAppTemplate {
  slug: string;
  parameters: string[];
}
export const WHATSAPP_TEMPLATE_BODIES: Record<WhatsAppCustomerEvent, string> = {
  booking_received: "Hi {{1}}, {{2}} received your booking request {{3}} for {{4}}. Vehicle: {{5}}. This appointment is not confirmed yet. Please contact the workshop if you need to make changes.",
  booking_confirmation: "Hi {{1}}, {{2}} has confirmed your booking {{3}} for {{4}}. Vehicle: {{5}}. Please contact the workshop if you need to reschedule.",
  booking_rescheduled: "Hi {{1}}, {{2}} has rescheduled booking {{3}} from {{4}} to {{5}}. Vehicle: {{6}}. Please contact the workshop if the new time does not work for you.",
  booking_cancelled: "Hi {{1}}, {{2}} has cancelled booking {{3}} for {{4}}. Reason: {{5}}. Please contact the workshop to arrange another appointment.",
  reminder: "Hi {{1}}, {{2}} is reminding you of your confirmed appointment {{3}} on {{4}}. Vehicle: {{5}}. Please contact the workshop if you need to reschedule.",
  vehicle_ready: "Hi {{1}}, the work on your vehicle at {{2}} is complete and it is ready for collection. Job: {{3}}. Vehicle: {{4}}. Please contact the workshop to arrange collection.",
  quote: "Hi {{1}}, {{2}} has sent quotation {{3}} for {{4}}. Approve: {{5}}. Reject: {{6}}. Please review the quotation before making your decision.",
  invoice: "Hi {{1}}, {{2}} has sent invoice {{3}}. Total: {{4}}. Balance due: {{5}}. Due: {{6}}. Payment details: {{7}}. Thank you for your business.",
};

export function whatsappTemplateSlug(event: WhatsAppCustomerEvent): string {
  return `ceeda_${event === "reminder" ? "appointment_reminder" : event === "quote" ? "quotation" : event}`;
}

export function buildCustomerWhatsApp(event: WhatsAppCustomerEvent, details: {
  clientName: string; shopName: string; reference: string; scheduledAt?: string;
  previousScheduledAt?: string; vehicleInfo?: string | null; reason?: string | null;
  total?: string; currency?: string; balance?: string; dueDate?: string | null;
  approveUrl?: string; rejectUrl?: string; paymentUrl?: string | null;
}): { body: string; template: WhatsAppTemplate } {
  const date = (value?: string) => value ? appointmentTime(value) : "Please contact the workshop";
  const money = (value?: string) => `${Number(value ?? 0).toFixed(2)} ${details.currency ?? "AED"}`;
  const parameters = [details.clientName || "Customer", details.shopName, details.reference];
  switch (event) {
    case "booking_received": case "booking_confirmation": case "reminder":
      parameters.push(date(details.scheduledAt), details.vehicleInfo || "Your vehicle"); break;
    case "booking_rescheduled":
      parameters.push(date(details.previousScheduledAt), date(details.scheduledAt), details.vehicleInfo || "Your vehicle"); break;
    case "booking_cancelled":
      parameters.push(date(details.scheduledAt), details.reason || "Please contact the workshop for details"); break;
    case "vehicle_ready": parameters.push(details.vehicleInfo || "Your vehicle"); break;
    case "quote":
      if (!details.approveUrl || !details.rejectUrl) throw new Error("Quotation approval links are required");
      parameters.push(money(details.total), details.approveUrl, details.rejectUrl); break;
    case "invoice":
      parameters.push(money(details.total), money(details.balance ?? details.total),
        details.dueDate ? date(details.dueDate) : "Please contact the workshop",
        details.paymentUrl || "Please contact the workshop to arrange payment"); break;
  }
  // WhatsApp template parameters cannot contain tabs or line breaks.
  const safe = parameters.map((p) => p.replace(/[\r\n\t]/g, " ").trim());
  return {
    body: WHATSAPP_TEMPLATE_BODIES[event].replace(/\{\{(\d+)\}\}/g, (_, n) => safe[Number(n) - 1]),
    template: { slug: whatsappTemplateSlug(event), parameters: safe },
  };
}