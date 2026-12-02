import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  current: {} as Record<string, unknown>, saved: {} as Record<string, unknown>, notify: vi.fn(), send: vi.fn(),
}));
vi.mock("@workspace/db", () => {
  const bookingTable = { id: "booking_id", tenant_id: "tenant_id", scheduled_at: "scheduled_at", status: "status", seq: "seq" };
  function builder(rows: unknown[]) {
    const chain: any = { from: () => chain, where: () => chain, limit: async () => rows, returning: async () => rows,
      set: () => chain, values: () => chain, then: (resolve: any, reject: any) => Promise.resolve(rows).then(resolve, reject) };
    return chain;
  }
  return {
    bookingsTable: bookingTable, bookingActivityTable: {}, tenantsTable: {}, clientsTable: {}, vehiclesTable: {}, usersTable: {},
    db: {
      select: (columns: any) => builder(columns?.seq ? [{ seq: 1 }] : [state.current]),
      insert: (table: any) => builder(table === bookingTable ? [state.saved] : []),
      update: () => builder([state.saved]),
    },
  };
});
vi.mock("../lib/authCache.js", () => ({ getCachedTenantBySlug: async () => ({ id: "tenant-1", name: "Test Workshop" }) }));
vi.mock("../services/customerEmails.js", () => ({ notifyCustomerEvent: state.notify }));
vi.mock("../services/email.js", () => ({ sendEmail: state.send, bookingConfirmationEmailHtml: () => "<p>Confirmed</p>" }));
vi.mock("../services/sms.js", () => ({ sendWhatsApp: vi.fn(), bookingConfirmationSmsBody: () => "", isEventEnabled: async () => true }));
vi.mock("../lib/bookingCheckIn", () => ({
  checkInBooking: vi.fn(),
  confirmBooking: async () => ({ booking: state.saved, job: undefined, previousStatus: state.current.status }),
}));
import router from "./bookings.js";
const app = express(); app.use(express.json());
app.use((req: any, _res, next) => { req.user = { id: "owner-1", name: "Fixture owner" }; next(); });
app.use("/bookings", router);

beforeEach(() => {
  vi.clearAllMocks();
  state.current = { id: "booking-1", status: "pending", scheduled_at: new Date("2099-10-05T06:00:00Z") };
  state.saved = {
    ...state.current, ref: "BK-2099-0001", tenant_id: "tenant-1",
    updated_at: new Date("2099-10-01T06:00:00Z"), client_id: null,
  };
  state.notify.mockResolvedValue(undefined);
});
describe("booking customer-email trigger paths", () => {
  it("queues booking received only after the new booking is saved", async () => {
    const response = await request(app).post("/bookings?tenant=test").send({ scheduled_at: "2099-10-05T06:00:00Z" });
    expect(response.status).toBe(201);
    expect(state.notify).toHaveBeenCalledWith(expect.objectContaining({ event: "booking_received", id: "booking-1", tenantId: "tenant-1" }));
  });
  it("includes the previous time when an appointment is rescheduled", async () => {
    state.saved.scheduled_at = new Date("2099-10-06T06:00:00Z");
    const response = await request(app).put("/bookings/booking-1?tenant=test").send({ scheduled_at: "2099-10-06T06:00:00Z" });
    expect(response.status).toBe(200);
    expect(state.notify).toHaveBeenCalledWith(expect.objectContaining({ event: "booking_rescheduled", previousScheduledAt: "2099-10-05T06:00:00.000Z" }));
  });
  it("does not send rescheduling emails for ordinary edits or identical dates", async () => {
    await request(app).put("/bookings/booking-1?tenant=test").send({ notes: "Updated note" });
    await request(app).put("/bookings/booking-1?tenant=test").send({ scheduled_at: "2099-10-05T06:00:00Z" });
    expect(state.notify).not.toHaveBeenCalled();
  });
  it("rejects invalid rescheduling dates without an email", async () => {
    expect((await request(app).put("/bookings/booking-1?tenant=test").send({ scheduled_at: "invalid" })).status).toBe(400);
    expect(state.notify).not.toHaveBeenCalled();
  });
  it("queues cancellation only on a transition into cancelled", async () => {
    state.saved.status = "cancelled";
    const response = await request(app).post("/bookings/booking-1/status?tenant=test").send({ status: "cancelled", cancellation_note: "Customer request" });
    expect(response.status).toBe(200);
    expect(state.notify).toHaveBeenCalledWith(expect.objectContaining({ event: "booking_cancelled" }));
    state.notify.mockClear(); state.current.status = "cancelled";
    await request(app).post("/bookings/booking-1/status?tenant=test").send({ status: "cancelled" });
    expect(state.notify).not.toHaveBeenCalled();
  });
  it("does not resend confirmation on repeated status submissions", async () => {
    state.current.status = "confirmed"; state.saved.status = "confirmed"; state.saved.client_id = "client-1";
    expect((await request(app).post("/bookings/booking-1/status?tenant=test").send({ status: "confirmed" })).status).toBe(200);
    expect(state.send).not.toHaveBeenCalled();
  });
});