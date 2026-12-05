import { appointmentTime, type CustomerEmailEvent } from "./customerEmailTemplates.js";

export type WhatsAppCustomerEvent = Exclude<CustomerEmailEvent, "delivery_thank_you"> | "booking_confirmation" | "quote" | "invoice";
export interface WhatsAppTemplate {
  slug: string;
  parameters: string[];
  parameterNames?: string[];
}
export const WHATSAPP_TEMPLATE_BODIES: Record<WhatsAppCustomerEvent, string> = {
  booking_received: "Hi {{customer_name}}, {{workshop_name}} received your booking request {{reference}} for {{appointment_time}}. Vehicle: {{vehicle}}. This appointment is not confirmed yet. Please contact the workshop if you need to make changes.",
  booking_confirmation: "Hi {{customer_name}}, {{workshop_name}} has confirmed your booking {{reference}} for {{appointment_time}}. Vehicle: {{vehicle}}. Please contact the workshop if you need to reschedule.",
  booking_rescheduled: "Hi {{customer_name}}, {{workshop_name}} has rescheduled booking {{reference}} from {{previous_appointment_time}} to {{appointment_time}}. Vehicle: {{vehicle}}. Please contact the workshop if the new time does not work for you.",
  booking_cancelled: "Hi {{customer_name}}, {{workshop_name}} has cancelled booking {{reference}} for {{appointment_time}}. Reason: {{reason}}. Please contact the workshop to arrange another appointment.",
  reminder: "Hi {{customer_name}}, {{workshop_name}} is reminding you of your confirmed appointment {{reference}} on {{appointment_time}}. Vehicle: {{vehicle}}. Please contact the workshop if you need to reschedule.",
  vehicle_ready: "Hi {{customer_name}}, the work on your vehicle at {{workshop_name}} is complete and it is ready for collection. Job: {{reference}}. Vehicle: {{vehicle}}. Please contact the workshop to arrange collection.",
  quote: "Hi {{customer_name}}, {{workshop_name}} has sent quotation {{reference}} for {{total}}. Approve: {{approve_url}}. Reject: {{reject_url}}. Please review the quotation before making your decision.",
  invoice: "Hi {{customer_name}}, {{workshop_name}} has sent invoice {{reference}}. Total: {{total}}. Balance due: {{balance}}. Due: {{due_date}}. Payment details: {{payment_url}}. Thank you for your business.",
};

export function whatsappTemplateParameterNames(event: WhatsAppCustomerEvent): string[] {
  return [...WHATSAPP_TEMPLATE_BODIES[event].matchAll(/\{\{([a-z0-9_]+)\}\}/g)].map((match) => match[1]);
}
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
  const parameterNames = whatsappTemplateParameterNames(event);
  if (parameterNames.length !== safe.length) throw new Error("WhatsApp template parameters do not match the message");
  return {
    body: WHATSAPP_TEMPLATE_BODIES[event].replace(/\{\{([a-z0-9_]+)\}\}/g, (_, name) => safe[parameterNames.indexOf(name)]),
    template: { slug: whatsappTemplateSlug(event), parameters: safe, parameterNames },
  };
}