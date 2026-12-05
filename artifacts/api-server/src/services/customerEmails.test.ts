import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ query: vi.fn(), send: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock("@workspace/db", () => ({ pool: { query: mocks.query } }));
vi.mock("./email.js", () => ({
  sendEmail: mocks.send, baseTemplate: (shop: string, body: string) => `${shop}${body}`,
}));
vi.mock("../lib/logger.js", () => ({ logger: { warn: mocks.warn, error: mocks.error } }));
import { customerEmailEnabled, customerEmailId, drainCustomerEmails, isCurrentCustomerEmail, notifyCustomerEvent, queueCustomerEmail, queueAppointmentReminders } from "./customerEmails.js";

const context = {
  id: "booking-1", tenant_id: "tenant-1", client_id: "client-1", client_name: "Demo",
  email: "test@example.invalid", shop_name: "Test Workshop", ref: "BK-001",
  scheduled_at: new Date("2099-10-06T06:00:00.000Z"), status: "confirmed", vehicle_info: "Demo Car", notifications: {},
};
beforeEach(() => { vi.stubEnv("REPLIT_DEPLOYMENT", "1"); vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("RESEND_API_KEY", "test-only"); vi.clearAllMocks(); mocks.query.mockReset(); mocks.send.mockReset(); });
afterEach(() => vi.unstubAllEnvs());
describe("customer email events", () => {
  it("only sends a thank-you after actual delivery, never at work done or payment", () => {
    for (const status of ["completed", "invoiced", "paid", "cancelled"]) {
      expect(isCurrentCustomerEmail("delivery_thank_you", { status })).toBe(false);
    }
    expect(isCurrentCustomerEmail("delivery_thank_you", { status: "delivered" })).toBe(true);
  });
  it("uses stable UUIDs for retries, but new identities for new appointments", () => {
    expect(customerEmailId("same")).toBe(customerEmailId("same"));
    expect(customerEmailId("same")).not.toBe(customerEmailId("rescheduled"));
    expect(customerEmailId("same")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  it("defaults the new email events on and respects explicit opt-outs", () => {
    expect(customerEmailEnabled(null, "vehicle_ready")).toBe(true);
    expect(customerEmailEnabled({ vehicle_ready: { email: false } }, "vehicle_ready")).toBe(false);
  });
  it("skips cancelled, checked-in, past, pending and superseded reminders", () => {
    const slot = context.scheduled_at.toISOString();
    for (const status of ["cancelled", "checked_in", "completed", "pending"]) {
      expect(isCurrentCustomerEmail("reminder", { ...context, status }, slot)).toBe(false);
    }
    expect(isCurrentCustomerEmail("reminder", context, "2000-01-01T00:00:00Z")).toBe(false);
    expect(isCurrentCustomerEmail("reminder", context, slot, new Date("2100-01-01"))).toBe(false);
    expect(isCurrentCustomerEmail("reminder", context, slot)).toBe(true);
  });
  it("only sends collection messages after work is done, not after cancellation or collection", () => {
    expect(isCurrentCustomerEmail("vehicle_ready", { status: "completed" })).toBe(true);
    expect(isCurrentCustomerEmail("vehicle_ready", { status: "in_progress" })).toBe(false);
    expect(isCurrentCustomerEmail("vehicle_ready", { status: "cancelled" })).toBe(false);
    expect(isCurrentCustomerEmail("vehicle_ready", { status: "delivered" })).toBe(false);
  });
  it("does not queue or deliver customer emails from previews", async () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(await queueCustomerEmail({ event: "booking_received", kind: "booking", id: "b", tenantId: "t", version: "created" })).toBe(false);
    await drainCustomerEmails();
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("queues an idempotent message with the correct tenant, subject and recipient", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ ...context, status: "pending" }] }).mockResolvedValueOnce({ rowCount: 1 });
    expect(await queueCustomerEmail({ event: "booking_received", kind: "booking", id: context.id, tenantId: context.tenant_id, version: "created" })).toBe(true);
    expect(mocks.query.mock.calls[1][0]).toContain("ON CONFLICT (id) DO NOTHING");
    expect(mocks.query.mock.calls[1][1]).toContain("test@example.invalid");
  });
  it("does not queue messages without a recipient or with the event disabled", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ ...context, email: null }] });
    expect(await queueCustomerEmail({ event: "booking_received", kind: "booking", id: "b", tenantId: "t", version: "v" })).toBe(false);
    mocks.query.mockResolvedValueOnce({ rows: [{ ...context, notifications: { vehicle_ready: { email: false } } }] });
    expect(await queueCustomerEmail({ event: "vehicle_ready", kind: "job", id: "j", tenantId: "t", version: "v" })).toBe(false);
    expect(mocks.query).toHaveBeenCalledTimes(2);
  });
  it("logs queue failures without breaking an already-saved booking", async () => {
    mocks.query.mockRejectedValueOnce(new Error("DB unavailable"));
    await expect(notifyCustomerEvent({ event: "booking_received", kind: "booking", id: "b", tenantId: "t", version: "v" })).resolves.toBeUndefined();
    expect(mocks.error).toHaveBeenCalled();
  });
  it("scans confirmed appointments in the next 24 hours with persistent deduplication", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });
    const now = new Date("2026-10-04T10:00:00Z");
    await queueAppointmentReminders(now);
    const [sql, args] = mocks.query.mock.calls[0];
    expect(sql).toContain("b.status = 'confirmed'");
    expect(sql).toContain("NOT EXISTS");
    expect(sql).toContain("m.id =");
    expect(args[1].getTime() - args[0].getTime()).toBe(24 * 60 * 60_000);
  });
});

function queued(event = "reminder") {
  return {
    id: "message-1", tenant_id: "tenant-1", event, to_address: context.email, subject: "Reminder", body: "<p>Reminder</p>",
    related_type: "booking", related_id: context.id,
    error: JSON.stringify({ customerEmail: 1, attempts: 1, nextAttemptAt: Date.now() + 300_000, scheduledAt: context.scheduled_at.toISOString() }),
  };
}
describe("durable customer email delivery", () => {
  it("skips thank-you mail when the signed handover no longer matches", async () => {
    const row = { ...queued("delivery_thank_you"), related_type: "job",
      error: JSON.stringify({ customerEmail: 1, attempts: 1, handoverAt: "2026-12-05T12:00:00.000Z" }) };
    mocks.query.mockResolvedValueOnce({ rows: [row] })
      .mockResolvedValueOnce({ rows: [{ ...context, status: "delivered", handover_at: "2026-12-06T12:00:00.000Z" }] })
      .mockResolvedValueOnce({ rowCount: 1 });
    await drainCustomerEmails();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("delivers a signed delivery thank-you using the persistent idempotency key", async () => {
    const handoverAt = "2026-12-05T12:00:00.000Z";
    const row = { ...queued("delivery_thank_you"), related_type: "job",
      error: JSON.stringify({ customerEmail: 1, attempts: 1, handoverAt }) };
    mocks.query.mockResolvedValueOnce({ rows: [row] })
      .mockResolvedValueOnce({ rows: [{ ...context, status: "delivered", handover_at: handoverAt }] })
      .mockResolvedValueOnce({ rowCount: 1 });
    mocks.send.mockResolvedValueOnce({ success: true, id: "provider-thanks" });
    await drainCustomerEmails();
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: row.id }));
  });
  it("does not exhaust pending-message retries while the sender is unconfigured", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    await drainCustomerEmails();
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("claims messages with cross-replica leases and uses provider idempotency", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [queued()] }).mockResolvedValueOnce({ rows: [context] }).mockResolvedValueOnce({ rowCount: 1 });
    mocks.send.mockResolvedValueOnce({ success: true, id: "provider-1" });
    await drainCustomerEmails();
    expect(mocks.query.mock.calls[0][0]).toContain("FOR UPDATE SKIP LOCKED");
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: "message-1", to: context.email }));
    expect(mocks.query.mock.calls[2][0]).toContain("status='sent'");
  });
  it("retries a provider failure instead of marking the message sent", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [queued()] }).mockResolvedValueOnce({ rows: [context] }).mockResolvedValueOnce({ rowCount: 1 });
    mocks.send.mockResolvedValueOnce({ success: false, reason: "no_api_key" });
    await drainCustomerEmails();
    expect(mocks.query.mock.calls[2][1][2]).toBe("retrying");
    expect(mocks.query.mock.calls[2][1][3]).toContain("Email sender is not configured");
  });
  it("skips a reminder cancelled or rescheduled after it was queued", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [queued()] }).mockResolvedValueOnce({ rows: [{ ...context, status: "cancelled" }] }).mockResolvedValueOnce({ rowCount: 1 });
    await drainCustomerEmails();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.query.mock.calls[2][0]).toContain("status='skipped'");
  });
  it("skips a queued message when its recipient or preferences change", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [queued()] }).mockResolvedValueOnce({ rows: [{ ...context, notifications: { reminder: { email: false } } }] }).mockResolvedValueOnce({ rowCount: 1 });
    await drainCustomerEmails();
    expect(mocks.send).not.toHaveBeenCalled();
  });
});