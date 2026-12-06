import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  integration: undefined as { enabled: boolean; config: unknown } | undefined,
  create: vi.fn(), retrieve: vi.fn(), expire: vi.fn(), construct: vi.fn(),
}));
vi.mock("@workspace/db", async original => ({
  ...await original<typeof import("@workspace/db")>(),
  db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => mocks.integration ? [mocks.integration] : [] }) }) }) },
}));
vi.mock("stripe", () => ({
  default: class {
    constructor(key: string) { mocks.construct(key); }
    checkout = { sessions: { create: mocks.create, retrieve: mocks.retrieve, expire: mocks.expire } };
  },
}));
import { createWorkshopInvoiceLink, invoiceBalance, workshopStripeKey } from "./invoicePayments";
import { invoiceEmailHtml, quotationEmailHtml } from "./email";
const opts = { tenantId: "shop", invoiceId: "inv", invoiceRef: "INV-test", totalCents: 7500, currency: "AED", receiptUrl: "https://example.invalid/receipt" };
const open = { id: "cs_live_fixture", url: "https://checkout.stripe.com/c/pay/cs_live_fixture", status: "open", payment_status: "unpaid", amount_total: 7500, currency: "aed", metadata: { tenant_id: "shop", invoice_id: "inv" } };
afterEach(() => vi.unstubAllEnvs());
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("REPLIT_DEPLOYMENT", "1");
  mocks.integration = { enabled: true, config: { secret_key: "sk_live_fixture" } };
  mocks.create.mockResolvedValue(open);
  mocks.retrieve.mockResolvedValue(open);
  mocks.expire.mockResolvedValue({});
});
describe("workshop invoice payment eligibility", () => {
  it("uses escaped staff names in invoice and quotation emails", () => {
    const common = { shopName: "Workshop", clientName: "Customer", total: "100", currency: "AED", preparedByName: "Owner <Name>" };
    for (const html of [invoiceEmailHtml({ ...common, invoiceRef: "INV-TEST" }), quotationEmailHtml({ ...common, quoteRef: "QT-TEST" })]) {
      expect(html).toContain("Prepared by: Owner &lt;Name&gt;");
      expect(html).not.toContain("Prepared by: Owner <Name>");
    }
  });
  it.each([undefined, { enabled: false, config: { secret_key: "sk_live_fixture" } }, { enabled: true, config: {} }, { enabled: true, config: { secret_key: "sk_live_••••••••" } }])("never uses platform billing for a missing/disabled/incomplete workshop integration: %j", async integration => {
    mocks.integration = integration;
    expect(await createWorkshopInvoiceLink(opts)).toBeNull();
    expect(mocks.construct).not.toHaveBeenCalled();
  });
  it("blocks live credentials and all checkout creation in preview", async () => {
    expect(workshopStripeKey(mocks.integration, false)).toBeNull();
    vi.stubEnv("REPLIT_DEPLOYMENT", "0");
    expect(await createWorkshopInvoiceLink(opts)).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("uses only the configured workshop key and binds the session to its invoice", async () => {
    expect(await createWorkshopInvoiceLink(opts)).toEqual({ url: open.url, sessionId: open.id });
    expect(mocks.construct).toHaveBeenCalledWith("sk_live_fixture");
    expect(mocks.create.mock.calls[0][0]).toMatchObject({ metadata: { tenant_id: "shop", invoice_id: "inv" } });
  });
  it("gives simultaneous retries the same provider idempotency key", async () => {
    await Promise.all([createWorkshopInvoiceLink(opts), createWorkshopInvoiceLink(opts)]);
    expect(mocks.create.mock.calls[0][1].idempotencyKey).toBe(mocks.create.mock.calls[1][1].idempotencyKey);
    expect(mocks.create.mock.calls[0][1].idempotencyKey).toMatch(/^workshop-invoice-/);
  });
  it("reuses only a matching open workshop-owned session", async () => {
    expect(await createWorkshopInvoiceLink({ ...opts, existingSessionId: open.id })).toEqual({ url: open.url, sessionId: open.id });
    expect(mocks.create).not.toHaveBeenCalled();
    mocks.retrieve.mockResolvedValue({ ...open, metadata: { invoice_id: "inv" } });
    expect(await createWorkshopInvoiceLink({ ...opts, existingSessionId: open.id })).toBeNull();
  });
  it("retires an old balance before creating a link for the remaining balance", async () => {
    mocks.retrieve.mockResolvedValue({ ...open, amount_total: 10000 });
    await createWorkshopInvoiceLink({ ...opts, existingSessionId: open.id });
    expect(mocks.expire).toHaveBeenCalledWith(open.id);
    expect(mocks.create.mock.calls[0][0].line_items[0].price_data.unit_amount).toBe(7500);
  });
  it("does not create another payment session when payment is complete or Stripe cannot be checked", async () => {
    mocks.retrieve.mockResolvedValue({ ...open, status: "complete" });
    expect(await createWorkshopInvoiceLink({ ...opts, existingSessionId: open.id })).toBeNull();
    mocks.retrieve.mockRejectedValue(new Error("Unavailable"));
    expect(await createWorkshopInvoiceLink({ ...opts, existingSessionId: open.id })).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("deducts counter payments and advances, and excludes paid, void or invalid invoices", () => {
    expect(invoiceBalance({ total: "100", paid_amount: "25", advance_from_quotation: "30" })).toMatchObject({ cents: 4500, payable: true });
    expect(invoiceBalance({ total: "100", paid_amount: "100" })).toMatchObject({ paid: true, payable: false });
    expect(invoiceBalance({ status: "paid", total: "100" }).payable).toBe(false);
    expect(invoiceBalance({ status: "void", total: "100" }).payable).toBe(false);
    expect(invoiceBalance({ total: "NaN" }).payable).toBe(false);
    expect(invoiceBalance({ total: "100", advance_from_quotation: "100" }).paid).toBe(true);
  });
});
describe("invoice email payment display", () => {
  const base = { shopName: "Workshop", invoiceRef: "INV-test", clientName: "Customer", total: "100.00", currency: "AED" };
  it("omits Pay Now and legacy checkout links when no eligible URL is supplied", () => {
    const html = invoiceEmailHtml(base);
    expect(html).not.toContain("Pay Now");
    expect(html).not.toContain("checkout.stripe.com");
  });
  it.each([
    { paymentStatus: "paid" as const }, { paidAmount: "100.00" }, { advanceFromQuotation: "100.00" },
    { paidAmount: "60.00", advanceFromQuotation: "40.00" },
  ])("shows Paid instead of a stale checkout link for settled invoices: %j", patch => {
    const html = invoiceEmailHtml({ ...base, ...patch, paymentUrl: open.url });
    expect(html).toContain(">Paid</p>");
    expect(html).not.toContain("Pay Now");
    expect(html).not.toContain(open.url);
    expect(html).toContain("0.00");
  });
  it("shows a verified payment link for an outstanding partial balance", () => {
    const html = invoiceEmailHtml({ ...base, paidAmount: "25", advanceFromQuotation: "30", paymentUrl: open.url });
    expect(html).toContain("Pay Now");
    expect(html).toContain("45.00");
    expect(html).toContain("Payments Received");
  });
});
