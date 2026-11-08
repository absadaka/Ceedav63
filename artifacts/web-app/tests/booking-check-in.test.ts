import assert from "node:assert/strict";
import test from "node:test";
import { checkInBooking } from "../src/lib/bookingCheckIn";

test("check-in sends corrected or explicitly overridden mileage and surfaces errors", async () => {
  const fetchBefore = globalThis.fetch;
  const windowBefore = (globalThis as any).window;
  const conflict = { error: "Reading is below 34,000 km", code: "mileage_override_required", expected_mileage_in: null, expected_vehicle_mileage: "34000" };
  try {
    for (const [answers, expected] of [
      [["35000"], { status: "checked_in", mileage_in: "35000" }],
      [["100", "Odometer replacement"], { status: "checked_in", mileage_in: "100", mileage_override: true, mileage_override_reason: "Odometer replacement", expected_mileage_in: null, expected_vehicle_mileage: "34000" }],
    ] as const) {
      let calls = 0;
      const queue: (string | null)[] = [...answers];
      (globalThis as any).window = { prompt: () => queue.shift() };
      globalThis.fetch = (async (_url, options) => {
        calls++;
        if (calls === 1) return new Response(JSON.stringify(conflict), { status: 409 });
        assert.deepEqual(JSON.parse(String(options?.body)), expected);
        return new Response(JSON.stringify({ job: { id: "created" } }));
      }) as typeof fetch;
      assert.equal((await checkInBooking("/api/bookings/test/status")).job.id, "created");
      assert.equal(calls, 2);
    }
    (globalThis as any).window = { prompt: () => null };
    globalThis.fetch = (async () => new Response(JSON.stringify(conflict), { status: 409 })) as typeof fetch;
    await assert.rejects(checkInBooking("/test"), /cancelled/);
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: "Vehicle could not be verified", code: "vehicle_not_found" }), { status: 409 })) as typeof fetch;
    await assert.rejects(checkInBooking("/test"), /Vehicle could not be verified/);
  } finally {
    globalThis.fetch = fetchBefore;
    (globalThis as any).window = windowBefore;
  }
});
