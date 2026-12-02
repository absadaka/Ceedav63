import test from "node:test";
import assert from "node:assert/strict";
import { loadPendingJobBookings } from "../src/lib/pendingJobBookings";

test("loads all pending booking pages, deduplicates and puts newest bookings first", async () => {
  const original = globalThis.fetch;
  const requests: string[] = [];
  try {
    globalThis.fetch = (async input => {
      const url = new URL(String(input), "http://fixture"); requests.push(url.search);
      assert.equal(url.searchParams.get("awaiting_job_card"), "true");
      assert.equal(url.searchParams.get("tenant"), "demo workshop");
      const page = Number(url.searchParams.get("page"));
      return new Response(JSON.stringify({
        rows: page === 1
          ? Array.from({ length: 100 }, (_, index) => ({ id: String(index), created_at: "2026-01-01" }))
          : [{ id: "latest", created_at: "2026-12-01" }, { id: "1", created_at: "2026-01-01" }],
        total: 102,
      }));
    }) as typeof fetch;
    const rows = await loadPendingJobBookings("", "demo workshop");
    assert.equal(rows.length, 101);
    assert.equal(rows[0].id, "latest");
    assert.equal(requests.length, 2);
  } finally { globalThis.fetch = original; }
});

test("surfaces failed or malformed bookings responses instead of showing an empty New lane", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = (async () => new Response("{}", { status: 403 })) as typeof fetch;
    await assert.rejects(loadPendingJobBookings("", "demo"), /permission/);
    globalThis.fetch = (async () => new Response(JSON.stringify({ total: 1 }))) as typeof fetch;
    await assert.rejects(loadPendingJobBookings("", "demo"), /Pending bookings could not be loaded/);
  } finally { globalThis.fetch = original; }
});
