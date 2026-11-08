import assert from "node:assert/strict";
import test from "node:test";
import { checkInBooking } from "../src/lib/bookingCheckIn";
test("booking check-in sends no mileage and surfaces errors", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = (async (_url, options) => {
      assert.deepEqual(JSON.parse(String(options?.body)), { status: "checked_in" });
      return new Response(JSON.stringify({ job: { id: "created" } }));
    }) as typeof fetch;
    assert.equal((await checkInBooking("/test")).job.id, "created");
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: "Booking not found" }), { status: 404 })) as typeof fetch;
    await assert.rejects(checkInBooking("/test"), /Booking not found/);
  } finally { globalThis.fetch = original; }
});
