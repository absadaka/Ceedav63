import { describe, expect, it } from "vitest";
import { approvalChanges, itemChanges, quotationItemsMatch } from "./quotationRevision";

const item = { id: "a", description: "Oil service", qty: "1", unit_price: "50.00", part_number: "OIL" };
describe("quotation revisions", () => {
  it("includes zero-priced new work in both scope comparison and the change summary", () => {
    const extra = { ...item, id: "b", description: "Brake check", unit_price: "0" };
    expect(quotationItemsMatch([item, extra], [item])).toBe(false);
    expect(itemChanges([item], [item, extra])).toEqual(["Added: Brake check (quantity 1, unit price 0.00; zero-priced item)."]);
  });
  it("summarizes quantity, price, description and part-number changes", () => {
    const changes = itemChanges([item], [{ ...item, description: "Premium oil service", qty: "2", unit_price: "60", part_number: "OIL-2" }]);
    expect(changes[0]).toContain("quantity 1 → 2");
    expect(changes[0]).toContain("unit price 50.00 → 60.00");
    expect(changes[0]).toContain("Premium oil service");
    expect(changes[0]).toContain("OIL → OIL-2");
  });
  it("summarizes removals and discount changes", () => {
    expect(itemChanges([item], [])[0]).toContain("Removed: Oil service");
    expect(itemChanges([{ ...item, discount: "0" }], [{ ...item, discount: "10" }])[0]).toContain("discount 0.00 → 10.00");
  });
  it("does not reset approval for formatting-only saves or identical explicit syncs", () => {
    expect(itemChanges([item], [{ ...item, id: "new-line-id", qty: "1.00", unit_price: "50" }])).toEqual([]);
  });
  it("counts duplicate descriptions and quantities rather than collapsing scope", () => {
    expect(quotationItemsMatch([item, { ...item, id: "b" }], [item])).toBe(false);
    expect(quotationItemsMatch([item], [{ ...item, qty: "2" }])).toBe(false);
  });
  it("ignores separate discount lines but never excludes a zero-priced service", () => {
    expect(quotationItemsMatch([item], [item, { ...item, id: "discount", type: "discount", unit_price: "-5" }])).toBe(true);
    expect(quotationItemsMatch([item], [item, { ...item, id: "free", description: "Free check", unit_price: "0" }])).toBe(false);
  });
  it("keeps quoted pricing authoritative when job price is an unpriced inspection estimate", () => {
    expect(quotationItemsMatch([{ ...item, unit_price: "0" }], [item])).toBe(true);
  });
  it("shows only changes since the latest revoked approval and ignores malformed/unrelated notes", () => {
    const note = (changes: string[], wasApproved: boolean, quotationId = "q") => ({ type: "quotation_revision", note: JSON.stringify({ quotationId, changes, wasApproved }) });
    expect(approvalChanges([
      note(["Older revision"], true), note(["More old changes"], false),
      note(["New price"], true), note(["New quantity"], false), note(["Other quote"], true, "other"),
      { type: "quotation_revision", note: "not JSON" }, { type: "report", note: "report" },
    ], "q")).toEqual(["New price", "New quantity"]);
  });
});
