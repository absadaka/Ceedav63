import { describe, expect, it } from "vitest";
import { mileageNumber, validateMileageChange } from "./jobMileage";

describe("mileage readings and explicit lower-reading corrections", () => {
  it.each(["-1", "1.5", "NaN", "Infinity", "100000000", "34,00", "1e4"])("rejects invalid mileage %s", value => {
    expect(() => mileageNumber(value)).toThrow("whole number");
  });
  it("normalizes whole numbers and historical thousands formatting", () => {
    expect(mileageNumber("34,000")).toBe(34000);
    expect(mileageNumber("34000.00")).toBe(34000);
    expect(mileageNumber("0")).toBe(0);
    expect(mileageNumber(null)).toBeNull();
  });
  it("blocks the reported 34,000 to 100 correction without confirmation and reason", () => {
    expect(() => validateMileageChange("34000", "100", "34000", {}, "mileage_in")).toThrow("Confirm a mileage override");
    expect(() => validateMileageChange("34000", "100", "34000", { mileage_override: true, mileage_override_reason: "  " }, "mileage_in")).toThrow("Confirm a mileage override");
  });
  it("requires reviewed baseline readings for an override", () => {
    expect(() => validateMileageChange("34000", "100", "34000", { mileage_override: true, mileage_override_reason: "Original entry was a typo" }, "mileage_in")).toThrow("Reload and review");
  });
  it("permits a deliberate, reasoned correction of the job reading", () => {
    expect(validateMileageChange("34000", "100", "34000", {
      mileage_override: true, mileage_override_reason: "Original job reading was entered incorrectly",
      expected_mileage_in: "34000", expected_vehicle_mileage: "34000",
    }, "mileage_in")).toEqual({ value: 100, changed: true, lower: true });
  });
  it("compares against the vehicle even if the job has no reading", () => {
    expect(() => validateMileageChange(null, "100", "34000", {}, "mileage_in")).toThrow("recorded 34,000");
  });
  it("does not require another override for an unchanged historical reading", () => {
    expect(validateMileageChange("100", "100", "34000", {}, "mileage_in").changed).toBe(false);
  });
  it("blocks clearing a recorded reading", () => {
    expect(() => validateMileageChange("34000", "", "34000", {}, "mileage_in")).toThrow("cannot be cleared");
  });
  it("prevents a stale form or override overwriting another user's reading", () => {
    expect(() => validateMileageChange("35000", "100", "35000", {
      mileage_override: true, mileage_override_reason: "Typo", expected_mileage_in: "34000", expected_vehicle_mileage: "34000",
    }, "mileage_in")).toThrow("Mileage has changed");
  });
  it("departure cannot fall below arrival without a reasoned override", () => {
    expect(() => validateMileageChange(null, "100", null, {}, "mileage_out", 34000)).toThrow("recorded 34,000");
  });
  it("accepts higher readings, including zero for a previously unrecorded vehicle", () => {
    expect(validateMileageChange("34000", "34001", "34000", {}, "mileage_in").lower).toBe(false);
    expect(validateMileageChange(null, 0, null, {}, "mileage_in").value).toBe(0);
  });
});
