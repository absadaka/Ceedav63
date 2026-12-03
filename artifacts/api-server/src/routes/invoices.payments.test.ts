import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
const fixture = vi.hoisted(() => ({
  invoice: {} as Record<string, any>, sendEmail: vi.fn(), link: vi.fn(),
}));
vi.mock("@workspace/db", async original => {
  const schema = await original<typeof import("@workspace/db")>();
  const rows = (table: unknown) => table === schema.invoicesTable ? [fixture.invoice]
    : table === schema.clientsTable ? [{ name: "Fixture customer", email: "customer@example.invalid" }]
    : table === schema.paymentsTable ? [{ amount: fixture.invoice.paid_amount ?? "0" }] : [];
  return {
    ...schema,
    db: {
      select: () => ({ from: (table: unknown) => ({
        where: () => ({ limit: async () => rows(table), then: (resolve: (value: unknown[]) => unknown) => Promise.resolve(rows(table)).then(resolve) }),
      }) }),
      execute: async () => ({ rows: [] }),
      update: () => ({ set: () => ({ where: () => ({ returning: async () => [fixture.invoice] }) }) }),
    },
  };
});
vi.mock("../lib/authCache.js", async original => ({
  ...await original<typeof import("../lib/authCache.js")>(),
  getCachedTenantBySlug: async () => ({ id: "shop", name: "Fixture workshop", currency: "AED" }),
}));
vi.mock("../services/invoicePayments.js", async original => ({
  ...await original<typeof import("../services/invoicePayments.js")>(),
  createWorkshopInvoiceLink: fixture.link,
}));
vi.mock("../services/email.js", async original => ({
  ...await original<typeof import("../services/email.js")>(), sendEmail: fixture.sendEmail,
}));
vi.mock("../services/invoiceAttachment.js", () => ({
  invoiceAttachment: async () => Buffer.from("fixture PDF"),
  InvoiceAttachmentError: class extends Error {},
}));
vi.mock("../lib/documentMessages", async original => ({
  ...await original<typeof import("../lib/documentMessages")>(),
  sendDocumentChannel: async (_context: unknown, channel: string, _to: unknown, send: () => Promise<unknown>) => ({ channel, ...await send() as object }),
}));
import router from "./invoices";
const app = express();
app.use(express.json());
app.use((req: any, _res, next) => { req.user = { id: "owner", role: "owner", tenantId: "shop" }; next(); });
app.use(router);
beforeEach(() => {
  vi.clearAllMocks();
  fixture.invoice = {
    id: "inv", tenant_id: "shop", ref: "INV-fixture", status: "sent", total: "100.00", paid_amount: "0.00",
    advance_from_quotation: "0.00", client_id: "customer", job_id: null, vehicle_id: null,
    created_at: new Date(), due_at: null, stripe_payment_url: "https://checkout.stripe.com/c/pay/cs_live_stale",
    stripe_session_id: "cs_live_stale",
  };
  fixture.link.mockResolvedValue(null);
  fixture.sendEmail.mockResolvedValue({ success: true });
});
const send = () => request(app).post("/inv/send?tenant=fixture").send({ channels: ["email"] });
const html = () => fixture.sendEmail.mock.calls[0]?.[0].html as string;
describe("invoice sending payment eligibility", () => {
  it("does not include a stored live checkout when the workshop has no eligible online payment setup", async () => {
    await send().expect(200);
    expect(html()).not.toContain("Pay Now");
    expect(html()).not.toContain("cs_live_stale");
  });
  it("shows Paid and never requests a checkout for a paid cash invoice with a stale live URL", async () => {
    Object.assign(fixture.invoice, { status: "paid", paid_amount: "100.00" });
    await send().expect(200);
    expect(fixture.link).not.toHaveBeenCalled();
    expect(html()).toContain(">Paid</p>");
    expect(html()).not.toContain("Pay Now");
    expect(html()).not.toContain("cs_live_stale");
  });
  it("also treats payment plus advance covering the total as settled even before status catches up", async () => {
    Object.assign(fixture.invoice, { paid_amount: "60.00", advance_from_quotation: "40.00" });
    await send().expect(200);
    expect(fixture.link).not.toHaveBeenCalled();
    expect(html()).toContain(">Paid</p>");
  });
  it("uses only a verified workshop link for the remaining balance, not the invoice's stale URL", async () => {
    Object.assign(fixture.invoice, { paid_amount: "25.00", advance_from_quotation: "30.00" });
    fixture.link.mockResolvedValue({ url: "https://checkout.stripe.com/c/pay/cs_live_verified", sessionId: "cs_live_verified" });
    await send().expect(200);
    expect(fixture.link).toHaveBeenCalledWith(expect.objectContaining({ totalCents: 4500, tenantId: "shop" }));
    expect(html()).toContain("Pay Now");
    expect(html()).toContain("cs_live_verified");
    expect(html()).not.toContain("cs_live_stale");
    expect(html()).toContain("45.00");
  });
  it("rejects void invoices before generating checkout or sending", async () => {
    fixture.invoice.status = "void";
    await send().expect(409);
    expect(fixture.link).not.toHaveBeenCalled();
    expect(fixture.sendEmail).not.toHaveBeenCalled();
  });
});
