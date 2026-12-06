import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { QueryClient } from "@tanstack/react-query";
import { fetchQuotationDetail, QuotationDetailLoadError } from "./quotationDetailQuery";
import { quotationDetailFixture } from "./quotationDetailQuery.fixture";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
function respond(body: unknown, status = 200) {
  globalThis.fetch = async () => new Response(JSON.stringify(body), { status });
}

for (const status of [401, 403, 404, 500, 503]) {
  test(`HTTP ${status} rejects even a valid-looking body`, async () => {
    respond(quotationDetailFixture(), status);
    await assert.rejects(fetchQuotationDetail("/quotation"), error => {
      assert.ok(error instanceof QuotationDetailLoadError);
      assert.equal(error.status, status);
      return true;
    });
  });
}

test("invalid JSON and network failures reject", async () => {
  globalThis.fetch = async () => new Response("<html>Unavailable</html>");
  await assert.rejects(fetchQuotationDetail("/quotation"), QuotationDetailLoadError);
  globalThis.fetch = async () => { throw new TypeError("Network unavailable"); };
  await assert.rejects(fetchQuotationDetail("/quotation"), /Network unavailable/);
});

for (const key of ["lineItems", "advancePayments"] as const) {
  for (const malformed of [undefined, null, {}, "bad", [null], [12], [{}]]) {
    test(`rejects malformed ${key}: ${JSON.stringify(malformed)}`, async () => {
      respond({ ...quotationDetailFixture(), [key]: malformed });
      await assert.rejects(fetchQuotationDetail("/quotation"), QuotationDetailLoadError);
    });
  }
}

test("rejects invalid financial values, quotation objects and approval changes", async () => {
  const valid = quotationDetailFixture();
  for (const bad of [
    null, {}, { ...valid, quotation: null },
    { ...valid, quotation: { ...valid.quotation, total: "NaN" } },
    { ...valid, lineItems: [{ ...valid.lineItems[0], description: {} }] },
    { ...valid, lineItems: [{ ...valid.lineItems[0], qty: "1 item" }] },
    { ...valid, lineItems: [{ ...valid.lineItems[0], line_total: "Infinity" }] },
    { ...valid, advancePayments: [{ id: "p", amount: "20 AED" }] },
    { ...valid, approvalChanges: {} },
    { ...valid, approvalChanges: [{}] },
  ]) {
    respond(bad);
    await assert.rejects(fetchQuotationDetail("/quotation"), QuotationDetailLoadError);
  }
});

test("preserves valid server fields, decimals, discounts and empty collections", async () => {
  const body = quotationDetailFixture();
  body.lineItems[0].line_total = "-10.50";
  respond(body);
  assert.deepEqual(await fetchQuotationDetail("/quotation"), body);
  respond({ ...body, lineItems: [], advancePayments: [] });
  assert.deepEqual((await fetchQuotationDetail("/quotation")).lineItems, []);
});

test("passes cancellation to fetch", async () => {
  const controller = new AbortController();
  globalThis.fetch = async (_url, options) => {
    assert.equal(options?.signal, controller.signal);
    return new Response(JSON.stringify(quotationDetailFixture()));
  };
  await fetchQuotationDetail("/quotation", controller.signal);
});

test("query cache keeps last valid details on failed refresh and recovers", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const options = { queryKey: ["quotation", "quote-1", "validated-detail"], queryFn: () => fetchQuotationDetail("/quotation"), staleTime: 0 };
  try {
    client.setQueryData(["quotation", "quote-1"], { lineItems: null });
    respond({}, 500);
    await assert.rejects(client.fetchQuery(options));
    assert.equal(client.getQueryData(options.queryKey), undefined);
    const original = quotationDetailFixture();
    respond(original);
    await client.fetchQuery(options);
    for (const invalid of [{ lineItems: null }, { advancePayments: {} }]) {
      respond({ ...original, ...invalid });
      await assert.rejects(client.fetchQuery(options));
      assert.deepEqual(client.getQueryData(options.queryKey), original);
    }
    const updated = { ...original, quotation: { ...original.quotation, notes: "Recovered notes" } };
    respond(updated);
    assert.deepEqual(await client.fetchQuery(options), updated);
    assert.equal(client.getQueryState(options.queryKey)?.status, "success");
  } finally {
    client.clear();
  }
});
