import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { fetchJobDetail, JobDetailLoadError, retryJobDetail } from "./jobDetailQuery";
import { fullJobDetail } from "./jobDetailQuery.fixture";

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
  const details = { ...fullJobDetail(), futureField: { enabled: true } };
  respond(200, details);
  assert.deepEqual(await fetchJobDetail("/api/jobs/test"), details);
});

test("passes cancellation and disables caching of job errors", async () => {
  const controller = new AbortController();
  let options: RequestInit | undefined;
  globalThis.fetch = async (_url, init) => {
    options = init;
    return new Response(JSON.stringify(fullJobDetail()));
  };
  await fetchJobDetail("/api/jobs/test", controller.signal);
  assert.equal(options?.signal, controller.signal);
  assert.equal(options?.cache, "no-store");
});

test("network failures retry only a bounded number of times", () => {
  assert.equal(retryJobDetail(0, new TypeError("Network failed")), true);
  assert.equal(retryJobDetail(2, new TypeError("Network failed")), false);
});

function recoverable(error: unknown): boolean {
  assert.ok(error instanceof JobDetailLoadError);
  assert.equal(error.status, 502);
  assert.match(error.message, /incomplete job details.*try again/i);
  assert.equal(retryJobDetail(0, error), true);
  assert.equal(retryJobDetail(2, error), false);
  return true;
}

test("every required collection rejects missing, null, non-array and invalid rows", async () => {
  const collections = [
    "statusHistory", "assignments", "timeLogs", "parts", "photos", "quoteLineItems",
    "quoteAdvancePayments", "inspectionParts", "techNotes", "reportNotes", "invoices",
    "quotationChanges", "comebackLinks",
  ];
  for (const field of collections) {
    for (const value of [undefined, null, {}, "invalid", [null], [{}]]) {
      respond(200, { ...fullJobDetail(), [field]: value });
      await assert.rejects(fetchJobDetail("/api/jobs/test"), recoverable, field);
    }
  }
});

test("invoice collections and linked quotation records are validated", async () => {
  for (const field of ["lineItems", "payments"]) {
    for (const value of [undefined, null, {}, "invalid", [null], [{}]]) {
      const details = fullJobDetail();
      Object.assign(details.invoices[0], { [field]: value });
      respond(200, details);
      await assert.rejects(fetchJobDetail("/api/jobs/test"), recoverable, field);
    }
  }
  for (const quotation of [undefined, {}, [], { id: "quote-1" }, "quote-1"]) {
    respond(200, { ...fullJobDetail(), quotation });
    await assert.rejects(fetchJobDetail("/api/jobs/test"), recoverable);
  }
});

test("decimal formats reject partial parses, non-finite values and wrong types", async () => {
  for (const value of ["", " ", "12 AED", "12.3.4", "1,000", "NaN", "Infinity", "0x10", "1e309", "9".repeat(400), null, {}, 12]) {
    for (const target of ["part", "inspection", "quoteLine", "invoiceLine", "advance", "payment", "quotation", "invoice"]) {
      const details = fullJobDetail();
      const row = target === "part" ? details.parts[0]
        : target === "inspection" ? details.inspectionParts[0]
        : target === "quoteLine" ? details.quoteLineItems[0]
        : target === "invoiceLine" ? details.invoices[0].lineItems[0]
        : target === "advance" ? details.quoteAdvancePayments[0]
        : target === "payment" ? details.invoices[0].payments[0]
        : target === "quotation" ? details.quotation! : details.invoices[0];
      const field = ["part", "inspection", "quoteLine", "invoiceLine"].includes(target) ? "qty"
        : ["advance", "payment"].includes(target) ? "amount" : "total";
      Object.assign(row, { [field]: value });
      respond(200, details);
      await assert.rejects(fetchJobDetail("/api/jobs/test"), recoverable, `${target}: ${String(value)}`);
    }
  }
});

test("computed totals and timer minutes require finite JSON numbers", async () => {
  for (const field of ["totalMinutes", "quoteTotalPaid", "quoteBalance", "minutes"]) {
    for (const value of ["12", "", null, {}]) {
      if (field === "minutes" && value === null) continue; // A running log has no duration yet.
      const details = fullJobDetail();
      Object.assign(field === "minutes" ? details.timeLogs[0] : details, { [field]: value });
      respond(200, details);
      await assert.rejects(fetchJobDetail("/api/jobs/test"), recoverable, field);
    }
    // JSON.stringify turns Infinity/NaN into null, which is valid for an
    // unfinished timer. An overflowing JSON numeric literal is still invalid.
    const body = JSON.stringify(fullJobDetail()).replace(
      new RegExp(`"${field}":(?:null|\\d+)`), `"${field}":1e400`,
    );
    globalThis.fetch = async () => new Response(body);
    await assert.rejects(fetchJobDetail("/api/jobs/test"), recoverable, field);
  }
});

test("all financial fields reject invalid decimal strings", async () => {
  const details = fullJobDetail();
  const rows = [
    [details.parts[0], ["qty", "unit_price", "line_total"]],
    [details.quoteLineItems[0], ["qty", "unit_price", "discount", "line_total"]],
    [details.invoices[0].lineItems[0], ["qty", "unit_price", "discount", "line_total"]],
    [details.quotation!, ["subtotal", "discount", "tax_rate", "tax_amount", "total", "advance_value", "advance_amount"]],
    [details.invoices[0], ["subtotal", "discount", "tax_rate", "tax_amount", "total", "paid_amount", "advance_from_quotation"]],
  ] as const;
  for (const [row, fields] of rows) {
    for (const field of fields) {
      const original = row[field as keyof typeof row];
      Object.assign(row, { [field]: "12 AED" });
      respond(200, details);
      await assert.rejects(fetchJobDetail("/api/jobs/test"), recoverable, field);
      Object.assign(row, { [field]: original });
    }
  }
});

test("valid decimals and nullable quotation advances are returned without coercion", async () => {
  for (const value of ["0", "0.00", "001.25", "-12.50", "+12.50", ".50", "12."]) {
    const details = fullJobDetail();
    details.parts[0].qty = value;
    respond(200, details);
    assert.deepEqual(await fetchJobDetail("/api/jobs/test"), details);
  }
});

test("nullable linked records and empty collections are valid", async () => {
  const details = fullJobDetail();
  details.job.quotation_id = null;
  details.quotation = null;
  details.workDispatch = null;
  details.checkIn = null;
  details.handover = null;
  details.deliveryFeedback = null;
  for (const key of Object.keys(details) as Array<keyof typeof details>) {
    if (Array.isArray(details[key])) Object.assign(details, { [key]: [] });
  }
  respond(200, details);
  assert.deepEqual(await fetchJobDetail("/api/jobs/test"), details);
});

test("legacy partial check-ins and old note attachments are preserved", async () => {
  for (const checkIn of [
    { version: 1, recordedAt: "2026-10-25" },
    { version: 1, recordedAt: "2026-10-25", damage: null, photos: null, services: null },
  ]) {
    const details = fullJobDetail();
    details.checkIn = checkIn;
    Object.assign(details.techNotes[0], { media: {} });
    respond(200, details);
    assert.deepEqual(await fetchJobDetail("/api/jobs/test"), details);
  }
});

test("malformed optional check-in collections cannot reach rendering", async () => {
  for (const field of ["services", "damage", "photos"]) {
    for (const value of [{}, "not-an-array", [null], [{}]]) {
      respond(200, { ...fullJobDetail(), checkIn: { version: 1, recordedAt: "2026-10-25", [field]: value } });
      await assert.rejects(fetchJobDetail("/api/jobs/test"), recoverable, field);
    }
  }
});

test("invalid job identities and renderable scalar fields are load errors", async () => {
  for (const job of [null, [], {}, { id: "" }, { ...fullJobDetail().job, id: 12 }, { ...fullJobDetail().job, client_name: {} }]) {
    respond(200, { ...fullJobDetail(), job });
    await assert.rejects(fetchJobDetail("/api/jobs/test"), recoverable);
  }
});
