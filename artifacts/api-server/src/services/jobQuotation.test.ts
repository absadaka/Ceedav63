import { describe, expect, it } from "vitest";
import { catalogMatch, missingQuotationItems, quotationLine } from "./jobQuotation";
import type { catalogItemsTable, jobPartsTable, quoteLineItemsTable } from "@workspace/db";

type Part = typeof jobPartsTable.$inferSelect;
type Catalog = typeof catalogItemsTable.$inferSelect;
type Line = typeof quoteLineItemsTable.$inferSelect;
const part = (patch: Partial<Part> = {}) => ({
  description: "Air Filter", part_number: null, catalog_item_id: null,
  qty: "1.00", unit_price: "67.00", ...patch,
} as Part);
const catalog = [
  { id: "a", name: "Air Filter", unit_price: "66.11", type: "part", sku: null },
  { id: "b", name: "Air Filter", unit_price: "67.00", type: "part", sku: null },
] as Catalog[];

describe("job quotation pricing", () => {
  it("preserves the saved Air Filter price regardless of duplicate catalog ordering", () => {
    for (const items of [catalog, [...catalog].reverse()]) {
      const line = quotationLine(part(), items, "q", 0);
      expect(line.unit_price).toBe("67.00");
      expect(line.line_total).toBe("67.00");
      expect(line.catalog_item_id).toBeNull();
    }
  });
  it("preserves a manual price override and the selected catalog identity", () => {
    const line = quotationLine(part({ catalog_item_id: "a", qty: "2.50", unit_price: "70.25" }), catalog, "q", 4);
    expect(line).toMatchObject({ catalog_item_id: "a", type: "part", unit_price: "70.25", line_total: "175.63", sort_order: 4 });
  });
  it("retains prices for custom items and later catalog price changes", () => {
    expect(quotationLine(part(), [], "q", 0).unit_price).toBe("67.00");
    expect(quotationLine(part({ catalog_item_id: "a" }), [{ ...catalog[0], unit_price: "99.00" }], "q", 0).unit_price).toBe("67.00");
  });
  it("keeps unpriced inspection estimation for a selected item or unique legacy match", () => {
    expect(quotationLine(part({ unit_price: "0.00", catalog_item_id: "a" }), catalog, "q", 0).unit_price).toBe("66.11");
    expect(quotationLine(part({ unit_price: "0.00" }), [catalog[1]], "q", 0).unit_price).toBe("67.00");
    expect(quotationLine(part({ unit_price: "0.00" }), [], "q", 0).unit_price).toBe("0.00");
    expect(quotationLine(part({ unit_price: "0.00", catalog_item_id: "a" }), [{ ...catalog[0], unit_price: "0.00" }], "q", 0).unit_price).toBe("0.00");
  });
  it("never prices an unselected placeholder from an ambiguous name or SKU", () => {
    expect(quotationLine(part({ unit_price: "0.00" }), catalog, "q", 0).unit_price).toBe("0.00");
    expect(catalogMatch(part({ part_number: "AF" }), catalog.map(c => ({ ...c, sku: "AF" })))).toBeUndefined();
  });
  it("uses a unique SKU before a duplicate name and never replaces a missing selected ID", () => {
    expect(catalogMatch(part({ part_number: "AF" }), [{ ...catalog[0], sku: "AF" }, catalog[1]])?.id).toBe("a");
    const line = quotationLine(part({ unit_price: "0.00", catalog_item_id: "removed" }), catalog, "q", 0);
    expect(line).toMatchObject({ catalog_item_id: "removed", unit_price: "0.00" });
  });
  it("matches duplicate descriptions one-for-one using catalog IDs where available", () => {
    const parts = [part({ catalog_item_id: "a" }), part({ catalog_item_id: "b" })];
    const lines = [{ ...quotationLine(parts[1], catalog, "q", 0), id: "line" }] as Line[];
    expect(missingQuotationItems(parts, lines)).toEqual([parts[0]]);
    expect(missingQuotationItems([part(), part()], [{ ...lines[0], catalog_item_id: null }])).toHaveLength(1);
  });
});
