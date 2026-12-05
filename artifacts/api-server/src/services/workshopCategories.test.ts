import { describe, expect, it, vi } from "vitest";
vi.mock("@workspace/db", () => ({ db: {}, tenantShopCategoriesTable: {} }));
import { parseSignupCategories } from "./workshopCategories.js";
import { WORKSHOP_CATEGORIES } from "@workspace/api-zod/workshop-categories";

describe("workshop category taxonomy", () => {
  it("has exactly the nine requested labels", () => {
    expect(WORKSHOP_CATEGORIES.map(category => category.label)).toEqual([
      "General Auto Repair", "Auto Mechanical", "Bodywork & Painting", "Tires & Wheel Services",
      "Electrical & Battery", "Car Care & Detailing", "EV & Hybrid Specialists", "Mobile Mechanics", "Motorcycle Repair",
    ]);
    const keys = WORKSHOP_CATEGORIES.map(category => category.key);
    expect(parseSignupCategories({ categories: keys })).toEqual(keys);
  });
  it.each([
    ["body_fixing", "bodywork_painting"], ["tires", "tires_wheel_services"],
    ["auto_care", "car_care_detailing"], ["multi_service", "general_auto_repair"],
  ])("preserves legacy single-category input %s", (type, expected) => {
    expect(parseSignupCategories({ type })).toEqual([expected]);
  });
  it("does not fall back to legacy input when the new input is invalid", () => {
    expect(() => parseSignupCategories({ categories: [], type: "auto_mechanical" })).toThrow();
  });
});
