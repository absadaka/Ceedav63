import { describe, expect, it, vi } from "vitest";
vi.mock("./email.js", () => ({
  baseTemplate: (shop: string, content: string) => `<header>${shop}</header>${content}<footer>Sent by ${shop} via ceeda</footer>`,
}));
import { appointmentTime, customerEmailTemplate, type CustomerEmailEvent } from "./customerEmailTemplates.js";

const details = {
  shopName: "Example Workshop", clientName: "Demo Customer", reference: "BK-2026-0001",
  scheduledAt: "2026-10-06T06:00:00.000Z", vehicleInfo: "Demo Car DEMO-001",
};
describe("simple customer email templates", () => {
  it.each<CustomerEmailEvent>(["booking_received", "booking_rescheduled", "booking_cancelled", "reminder", "vehicle_ready"])("renders %s with the shared workshop layout", (event) => {
    const template = customerEmailTemplate(event, details);
    expect(template.html).toContain("<header>Example Workshop</header>");
    expect(template.html).toContain("Demo Customer");
    expect(template.html).toContain("BK-2026-0001");
    expect(template.html).toContain("Sent by Example Workshop via ceeda");
    expect(template.subject).toContain("Example Workshop");
  });
  it("states that a received request is not confirmed", () => {
    expect(customerEmailTemplate("booking_received", details).html).toContain("not confirmed yet");
  });
  it("shows old and new Dubai appointment times when rescheduled", () => {
    const html = customerEmailTemplate("booking_rescheduled", { ...details, previousScheduledAt: "2026-10-05T10:00:00.000Z" }).html;
    expect(html).toContain("Previous appointment");
    expect(html).toContain("New appointment");
    expect(html).toContain("14:00 (Dubai time)");
    expect(html).toContain("10:00 (Dubai time)");
  });
  it("shows cancellation reasons without HTML injection", () => {
    const html = customerEmailTemplate("booking_cancelled", { ...details, reason: "<script>bad()</script>", clientName: '<img src=x onerror="bad()">', shopName: "A & B" }).html;
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("A &amp; B");
  });
  it("formats appointment time in Dubai regardless of server timezone", () => {
    expect(appointmentTime(details.scheduledAt)).toContain("10:00 (Dubai time)");
  });
  it("does not put a booking appointment in a vehicle collection email", () => {
    const html = customerEmailTemplate("vehicle_ready", { ...details, reference: "JOB-001", scheduledAt: undefined }).html;
    expect(html).toContain("Job reference");
    expect(html).toContain("ready for collection");
    expect(html).not.toContain(">Appointment<");
  });
});