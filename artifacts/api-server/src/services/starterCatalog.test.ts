import { describe, it, expect } from "vitest";
import { WORKSHOP_CATEGORIES } from "@workspace/api-zod/workshop-categories";
import { STARTER_CATALOG, STARTER_CURRENCY_FACTORS, starterCatalog, starterPrice, commonCheckInServices, catalogIdentity } from "@workspace/api-zod/starter-catalog";

describe("specialty starter catalogues", () => {
  it.each(WORKSHOP_CATEGORIES)("provides 15 services and 15 materials for $label", ({ key }) => {
    expect(STARTER_CATALOG[key].services).toHaveLength(15);
    expect(STARTER_CATALOG[key].materials).toHaveLength(15);
    const items = starterCatalog([key], "AED");
    expect(items.filter(item => item.type === "labour")).toHaveLength(15);
    expect(items.filter(item => item.type === "part")).toHaveLength(15);
    expect(new Set(items.map(item => item.key)).size).toBe(30);
    expect(new Set(items.map(item => item.sku)).size).toBe(30);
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
    expect(items[15].unit_price).toBe(starterPrice(12, currency));
  });
  it("deduplicates shared services/materials regardless of category selection order", () => {
    const categories = WORKSHOP_CATEGORIES.map(category => category.key);
    const items = starterCatalog(categories, "USD");
    expect(items.length).toBe(30);
    expect(new Set(items.map(catalogIdentity)).size).toBe(items.length);
    expect(new Set(items.map(item => item.sku)).size).toBe(items.length);
    expect(starterCatalog([...categories].reverse(), "USD")).toEqual(items);
    expect(items.filter(item => item.name === "Battery replacement (labour)").length).toBeLessThanOrEqual(1);
  });
  it("caps every specialty combination at 15 of each while representing every specialty", () => {
    for (let mask = 1; mask < 1 << WORKSHOP_CATEGORIES.length; mask++) {
      const categories = WORKSHOP_CATEGORIES.filter((_, i) => mask & (1 << i)).map(category => category.key);
      const items = starterCatalog(categories, "USD");
      expect(items.filter(item => item.type === "labour")).toHaveLength(15);
      expect(items.filter(item => item.type === "part")).toHaveLength(15);
      expect(new Set(items.map(catalogIdentity)).size).toBe(30);
      for (const category of categories) {
        const source = STARTER_CATALOG[category];
        expect(items.some(item => item.type === "labour" && source.services.some(([name]) => name === item.name))).toBe(true);
        expect(items.some(item => item.type === "part" && source.materials.some(([name]) => name === item.name))).toBe(true);
      }
    }
  });
  it("takes the highest-ranked unique entries in alternating specialty turns", () => {
    const categories = ["auto_mechanical", "car_care_detailing"] as const;
    const items = starterCatalog(categories, "USD");
    expect(items.slice(0, 4).map(item => item.name)).toEqual([
      STARTER_CATALOG.auto_mechanical.services[0][0],
      STARTER_CATALOG.car_care_detailing.services[0][0],
      STARTER_CATALOG.auto_mechanical.services[1][0],
      STARTER_CATALOG.car_care_detailing.services[1][0],
    ]);
    expect(items.filter(item => item.type === "labour" && item.sku.startsWith("START-2-"))).toHaveLength(8);
    expect(items.filter(item => item.type === "labour" && item.sku.startsWith("START-6-"))).toHaveLength(7);
  });
  it("does not suggest mechanical work for detailing or invent categories for legacy shops", () => {
    expect(commonCheckInServices(["car_care_detailing"])).toContain("Exterior hand wash");
    expect(commonCheckInServices(["car_care_detailing"]).join(" ")).not.toMatch(/oil change|brake|engine diagnostic/i);
    expect(commonCheckInServices([])).toEqual([]);
    expect(() => starterCatalog(["car_care_detailing"], "XXX")).toThrow("No starter price estimate");
  });
});
