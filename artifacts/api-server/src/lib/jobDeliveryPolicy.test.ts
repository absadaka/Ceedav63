import { describe, expect, it } from "vitest";
import { JobDeliveryBlocked, requirePaidDeliveryInvoice } from "./jobDeliveryPolicy";

describe("service-job delivery requires a current paid invoice", () => {
  it("blocks a missing invoice", () => {
    expect(() => requirePaidDeliveryInvoice(undefined)).toThrow("Create and fully pay an invoice");
  });
  it.each(["draft", "sent", "overdue", "partial", "cancelled", "void"])("blocks %s invoices", status => {
    expect(() => requirePaidDeliveryInvoice({ status })).toThrow("must be paid");
  });
  it("blocks a previously paid invoice whose job details changed", () => {
    expect(() => requirePaidDeliveryInvoice({ status: "paid" }, true)).toThrow("Sync it with the latest details");
  });
  it("prioritizes the sync message over an unpaid message", () => {
    expect(() => requirePaidDeliveryInvoice({ status: "sent" }, true)).toThrow("Sync it with the latest details");
  });
  it("allows only a paid, in-sync invoice", () => {
    expect(() => requirePaidDeliveryInvoice({ status: "paid" }, false)).not.toThrow();
  });
  it("provides a structured error for every entry point", () => {
    try { requirePaidDeliveryInvoice(undefined); } catch (error) {
      expect(error).toBeInstanceOf(JobDeliveryBlocked);
      expect((error as JobDeliveryBlocked).code).toBe("invoice_required");
    }
  });
});
