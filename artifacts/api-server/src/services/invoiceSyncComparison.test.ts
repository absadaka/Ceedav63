import { describe, expect, it } from "vitest";
import { invoiceNeedsSync, INVOICE_SYNC_REQUIRED, type SyncLine } from "./invoiceSyncComparison.js";

const line: SyncLine = {
  description: "Oil change", qty: "1.00", unit_price: "100.00",
  line_total: "100.00", type: "part",
};
const invoice = { subtotal: "100", total: "105", discount: "0", tax_rate: "5", tax_amount: "5" };

describe("invoice sync validation before payment", () => {
  it("allows matching content despite different decimal formatting", () => {
    expect(invoiceNeedsSync(invoice, [line], [{ ...line, qty: 1, unit_price: 100 }])).toBe(false);
  });
  it("requires sync when the latest job price increased, even if the old invoice is fully covered", () => {
    const paidInvoice = { ...invoice, paid_amount: "105" };
    expect(invoiceNeedsSync(paidInvoice, [line], [{ ...line, unit_price: "200", line_total: "200" }])).toBe(true);
    expect(INVOICE_SYNC_REQUIRED).toBe("The invoice has changed. Sync it with the latest details before continuing.");
  });
  it("detects changed quantity, description, discounts and part numbers even at the same total", () => {
    for (const change of [{ qty: "2" }, { description: "New oil change" }, { discount: "10" }, { part_number: "NEW" }]) {
      expect(invoiceNeedsSync(invoice, [line], [{ ...line, ...change }])).toBe(true);
    }
  });
  it("detects added and removed lines", () => {
    expect(invoiceNeedsSync(invoice, [line], [])).toBe(true);
    expect(invoiceNeedsSync(invoice, [line], [line, line])).toBe(true);
  });
  it("does not mistake reordering for changed invoice details", () => {
    const other = { ...line, description: "Filter" };
    const doubled = { ...invoice, subtotal: "200", tax_amount: "10", total: "210" };
    expect(invoiceNeedsSync(doubled, [line, other], [other, line])).toBe(false);
  });
  it("requires sync for outdated subtotal, VAT or total even with matching lines", () => {
    for (const change of [{ subtotal: "90" }, { tax_amount: "4" }, { total: "90" }]) {
      expect(invoiceNeedsSync({ ...invoice, ...change }, [line], [line])).toBe(true);
    }
  });
  it("honours the invoice's existing discount and tax rate", () => {
    expect(invoiceNeedsSync({ subtotal: "100", discount: "10", tax_rate: "5", tax_amount: "4.5", total: "94.5" }, [line], [line])).toBe(false);
  });
});
