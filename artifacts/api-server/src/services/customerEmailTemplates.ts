import { baseTemplate } from "./email.js";

export type CustomerEmailEvent = "booking_received" | "booking_rescheduled" | "booking_cancelled" | "reminder" | "vehicle_ready";
export interface CustomerEmailDetails {
  shopName: string;
  clientName: string;
  reference: string;
  scheduledAt?: string;
  previousScheduledAt?: string;
  vehicleInfo?: string;
  reason?: string | null;
}

export function escapeEmailText(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function appointmentTime(value: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dubai", day: "numeric", month: "long", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  }).format(new Date(value)) + " (Dubai time)";
}

const copy: Record<CustomerEmailEvent, { heading: string; intro: string; closing: string }> = {
  booking_received: {
    heading: "Booking received",
    intro: "We've received your booking request. Your appointment is not confirmed yet; we'll let you know once it is confirmed.",
    closing: "If you need to change anything, please contact the workshop.",
  },
  booking_rescheduled: {
    heading: "Booking rescheduled",
    intro: "Your booking time has been updated. Please see your new appointment time below.",
    closing: "If the new time doesn't work for you, please contact the workshop.",
  },
  booking_cancelled: {
    heading: "Booking cancelled",
    intro: "Your booking has been cancelled. You no longer need to attend this appointment.",
    closing: "To arrange another appointment, please contact the workshop.",
  },
  reminder: {
    heading: "Appointment reminder",
    intro: "This is a friendly reminder about your upcoming confirmed appointment.",
    closing: "We look forward to seeing you. If you need to reschedule, please contact the workshop.",
  },
  vehicle_ready: {
    heading: "Your vehicle is ready for collection",
    intro: "The work on your vehicle is complete, and it is ready for collection.",
    closing: "Please contact the workshop to arrange collection.",
  },
};

export function customerEmailTemplate(event: CustomerEmailEvent, details: CustomerEmailDetails): { subject: string; html: string } {
  const text = copy[event];
  const row = (label: string, value: string) => `<tr>
    <td style="font-size:13px;color:#71717a;padding:6px 0;">${escapeEmailText(label)}</td>
    <td align="right" style="font-size:13px;font-weight:600;color:#0a0a0a;padding:6px 0;">${escapeEmailText(value)}</td>
  </tr>`;
  const rows = [
    row(event === "vehicle_ready" ? "Job reference" : "Booking reference", details.reference),
    ...(details.previousScheduledAt ? [row("Previous appointment", appointmentTime(details.previousScheduledAt))] : []),
    ...(details.scheduledAt ? [row(event === "booking_rescheduled" ? "New appointment" : "Appointment", appointmentTime(details.scheduledAt))] : []),
    ...(details.vehicleInfo ? [row("Vehicle", details.vehicleInfo)] : []),
  ].join("");
  const content = `<h2 style="margin:0 0 8px;font-size:20px;color:#0a0a0a;">${text.heading}</h2>
    <p style="margin:0 0 24px;color:#71717a;font-size:14px;">Hi ${escapeEmailText(details.clientName)},</p>
    <p style="margin:0 0 16px;font-size:14px;color:#3f3f46;line-height:1.6;">${text.intro}</p>
    <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;"><tr>
      <td style="padding:12px 16px;background:#f4f4f5;border-radius:8px;">
        <table width="100%" cellpadding="0" cellspacing="0">${rows}</table>
      </td></tr></table>
    ${details.reason ? `<p style="margin:0 0 16px;font-size:14px;color:#3f3f46;">Reason: ${escapeEmailText(details.reason)}</p>` : ""}
    <p style="margin:0;font-size:14px;color:#3f3f46;line-height:1.6;">${text.closing}</p>`;
  return {
    subject: `${text.heading} — ${details.shopName.replace(/[\r\n]/g, " ")}`,
    html: baseTemplate(escapeEmailText(details.shopName), content),
  };
}