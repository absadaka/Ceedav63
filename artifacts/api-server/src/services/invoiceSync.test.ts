import { beforeEach, describe, expect, it, vi } from "vitest";
const { select, queue } = vi.hoisted(() => ({ select: vi.fn(), queue: [] as unknown[][] }));
vi.mock("@workspace/db", async (importOriginal) => ({
  ...await importOriginal<typeof import("@workspace/db")>(),
  db: { select },
}));
import { checkInvoiceNeedsSync } from "./invoiceSync.js";

const invoice = { id: "invoice", job_id: "job", quotation_id: "quote", subtotal: "100", discount: "0", tax_rate: "5", tax_amount: "5", total: "105" };
const part = { description: "Oil", qty: "1", unit_price: "100", line_total: "100", part_number: null };
const line = { ...part, type: "part", discount: "0", notes: null };

beforeEach(() => {
  queue.length = 0;
  select.mockReset();
  select.mockImplementation(() => {
    const rows = queue.shift() ?? [];
    const result = { from: () => result, where: () => result, limit: () => Promise.resolve(rows), then: (resolve: (rows: unknown[]) => unknown) => Promise.resolve(rows).then(resolve) };
    return result;
  });
});

describe("invoice sync source selection", () => {
  it("does not impose job sync rules on standalone invoices", async () => {
    expect(await checkInvoiceNeedsSync({ ...invoice, job_id: null }, "tenant")).toBe(false);
    expect(select).not.toHaveBeenCalled();
  });
  it("matches the Sync action by preferring job parts over quotation lines", async () => {
    queue.push([line], [part]);
    expect(await checkInvoiceNeedsSync(invoice, "tenant")).toBe(false);
    expect(select).toHaveBeenCalledTimes(2);
  });
  it("detects changed job parts", async () => {
    queue.push([line], [{ ...part, line_total: "200", unit_price: "200" }]);
    expect(await checkInvoiceNeedsSync(invoice, "tenant")).toBe(true);
  });
  it("does not require sync solely for quotation-created line classification or notes", async () => {
    queue.push([{ ...line, type: "labour", notes: "Customer request" }], [part]);
    expect(await checkInvoiceNeedsSync(invoice, "tenant")).toBe(false);
  });
  it("falls back to tenant-owned quotation lines when there are no job parts", async () => {
    queue.push([line], [], [{ id: "quote" }], [line]);
    expect(await checkInvoiceNeedsSync(invoice, "tenant")).toBe(false);
  });
  it("fails closed if the linked quotation cannot be verified", async () => {
    queue.push([line], [], []);
    await expect(checkInvoiceNeedsSync(invoice, "tenant")).rejects.toThrow("Linked quotation not found");
  });
  it("detects all parts removed when no quotation is available", async () => {
    queue.push([line], []);
    expect(await checkInvoiceNeedsSync({ ...invoice, quotation_id: null }, "tenant")).toBe(true);
  });
});
