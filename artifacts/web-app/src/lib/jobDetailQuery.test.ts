import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { fetchJobDetail, JobDetailLoadError, retryJobDetail } from "./jobDetailQuery";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
function respond(status: number, body: unknown) {
  globalThis.fetch = async () => new Response(JSON.stringify(body), {
    status, headers: { "Content-Type": "application/json" },
  });
}

test("a database 500 is a load failure, not a missing job", async () => {
  respond(500, { error: "Internal server error" });
  await assert.rejects(fetchJobDetail("/api/jobs/test"), (error: unknown) => {
    assert.ok(error instanceof JobDetailLoadError);
    assert.equal(error.status, 500);
    assert.match(error.message, /server could not load/i);
    assert.equal(retryJobDetail(0, error), true);
    assert.equal(retryJobDetail(2, error), false);
    return true;
  });
});

test("404 stays not found and is not retried", async () => {
  respond(404, { error: "Job not found" });
  await assert.rejects(fetchJobDetail("/api/jobs/test"), (error: unknown) => {
    assert.ok(error instanceof JobDetailLoadError);
    assert.equal(error.status, 404);
    assert.equal(retryJobDetail(0, error), false);
    return true;
  });
});

test("authentication and permission failures have distinct messages and no automatic retries", async () => {
  for (const status of [401, 403]) {
    respond(status, {});
    await assert.rejects(fetchJobDetail("/api/jobs/test"), (error: unknown) => {
      assert.ok(error instanceof JobDetailLoadError);
      assert.equal(error.status, status);
      assert.match(error.message, status === 401 ? /session has expired/i : /permission/i);
      assert.equal(retryJobDetail(0, error), false);
      return true;
    });
  }
});

test("a malformed successful response is not misreported as not found", async () => {
  respond(200, { error: "Unexpected error" });
  await assert.rejects(fetchJobDetail("/api/jobs/test"), (error: unknown) => error instanceof JobDetailLoadError && error.status === 502);
  globalThis.fetch = async () => new Response("<html>Unavailable</html>", { status: 200 });
  await assert.rejects(fetchJobDetail("/api/jobs/test"), (error: unknown) => error instanceof JobDetailLoadError && error.status === 502);
});

test("valid job data is returned unchanged", async () => {
  const details = { job: { id: "job-test", ref: "JOB-001" }, parts: [] };
  respond(200, details);
  assert.deepEqual(await fetchJobDetail("/api/jobs/test"), details);
});

test("passes cancellation and disables caching of job errors", async () => {
  const controller = new AbortController();
  let options: RequestInit | undefined;
  globalThis.fetch = async (_url, init) => {
    options = init;
    return new Response(JSON.stringify({ job: { id: "job-test" } }));
  };
  await fetchJobDetail("/api/jobs/test", controller.signal);
  assert.equal(options?.signal, controller.signal);
  assert.equal(options?.cache, "no-store");
});

test("network failures retry only a bounded number of times", () => {
  assert.equal(retryJobDetail(0, new TypeError("Network failed")), true);
  assert.equal(retryJobDetail(2, new TypeError("Network failed")), false);
});
