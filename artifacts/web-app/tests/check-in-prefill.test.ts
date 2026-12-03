import { strict as assert } from "node:assert";
import { test } from "node:test";
import { checkInPrefill } from "../src/lib/checkInPrefill";

test("prefills latest booking requirements and mileage instead of older job values", () => {
  assert.deepEqual(checkInPrefill(
    { customer_concern: "Old request", mileage_in: "1000" },
    { notes: "Oil Change and Brake Check\nCustomer reports noise", mileage_in: "25000" },
  ), { concern: "Oil Change and Brake Check\nCustomer reports noise", mileage: "25000" });
});

test("jobs without bookings use their own requirements and mileage", () => {
  assert.deepEqual(checkInPrefill({ customer_concern: "Check A/C", mileage_in: "12000" }),
    { concern: "Check A/C", mileage: "12000" });
});

test("missing booking values fall back to job values", () => {
  assert.deepEqual(checkInPrefill({ customer_concern: "Check brakes", mileage_in: "123" },
    { notes: " ", mileage_in: "" }), { concern: "Check brakes", mileage: "123" });
});

test("zero mileage is preserved and absent values remain blank", () => {
  assert.deepEqual(checkInPrefill({ mileage_in: "500" }, { mileage_in: 0 }),
    { concern: "", mileage: "0" });
  assert.deepEqual(checkInPrefill({}, { notes: null, mileage_in: null }),
    { concern: "", mileage: "" });
});
