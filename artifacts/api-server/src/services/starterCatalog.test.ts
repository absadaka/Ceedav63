import { describe, it, expect } from "vitest";
import { WORKSHOP_CATEGORIES } from "@workspace/api-zod/workshop-categories";
import { STARTER_CATALOG, STARTER_CURRENCY_FACTORS, starterCatalog, starterPrice, commonCheckInServices, catalogIdentity } from "@workspace/api-zod/starter-catalog";

describe("specialty starter catalogues", () => {
  it.each(WORKSHOP_CATEGORIES)("provides 10 services and 10 materials for $label", ({ key }) => {
    expect(STARTER_CATALOG[key].services).toHaveLength(10);
    expect(STARTER_CATALOG[key].materials).toHaveLength(10);
    const items = starterCatalog([key], "AED");
    expect(items.filter(item => item.type === "labour")).toHaveLength(10);
    expect(items.filter(item => item.type === "part")).toHaveLength(10);
    expect(new Set(items.map(item => item.key)).size).toBe(20);
    expect(new Set(items.map(item => item.sku)).size).toBe(20);
    for (const item of items) {
      expect(item.name.trim()).not.toBe("");
      expect(Number(item.unit_price)).toBeGreaterThan(0);
      expect(item.unit_price).toMatch(/^\d+\.\d{2}$/);
      expect(item.description).toContain("estimate");
    }
    expect(commonCheckInServices([key])).toEqual(items.filter(item => item.type === "labour").map(item => item.name));
  });
  it.each(Object.keys(STARTER_CURRENCY_FACTORS))("converts indicative prices into %s, not just the currency label", currency => {
    const items = starterCatalog(["car_care_detailing"], currency);
    expect(items[0].unit_price).toBe(starterPrice(15, currency));
    expect(items[10].unit_price).toBe(starterPrice(12, currency));
  });
  it("deduplicates shared services/materials regardless of category selection order", () => {
    const categories = WORKSHOP_CATEGORIES.map(category => category.key);
    const items = starterCatalog(categories, "USD");
    expect(items.length).toBeLessThan(180);
    expect(new Set(items.map(catalogIdentity)).size).toBe(items.length);
    expect(new Set(items.map(item => item.sku)).size).toBe(items.length);
    expect(starterCatalog([...categories].reverse(), "USD")).toEqual(items);
    expect(items.filter(item => item.name === "Battery replacement (labour)")).toHaveLength(1);
  });
  it("does not suggest mechanical work for detailing or invent categories for legacy shops", () => {
    expect(commonCheckInServices(["car_care_detailing"])).toContain("Exterior hand wash");
    expect(commonCheckInServices(["car_care_detailing"]).join(" ")).not.toMatch(/oil change|brake|engine/i);
    expect(commonCheckInServices([])).toEqual([]);
    expect(() => starterCatalog(["car_care_detailing"], "XXX")).toThrow("No starter price estimate");
  });
});
