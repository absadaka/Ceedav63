/**
 * PATCH /jobs/:id/parts/:partId — validation & recalc tests
 *
 * Boundary cases:
 *   - NaN / non-numeric qty and unit_price        → 400
 *   - zero qty                                    → 400
 *   - negative qty                                → 400
 *   - qty > 99,999                                → 400
 *   - negative unit_price                         → 400
 *   - unit_price > 99,999,999                     → 400
 *
 * Happy-path invariants:
 *   - Valid edit with no linked quotation         → 200, correct part returned, invoice sync called
 *   - Valid edit with draft quotation             → 200, quote-line payload exact, totals exact
 *   - Valid edit with sent quotation              → 200, same recalc (still mutable)
 *   - Discount + tax precision case               → 200, subtotal/tax/total match expected math
 *   - Duplicate descriptions                      → Nth part updates only Nth line, exact totals
 *   - Quantity-only edit                          → quoted price retained even for unpriced parts
 *   - Explicit price edit                         → quoted price replaced, line discount retained
 *   - Approval invalidation belongs to the outer revision transaction, tested
 *     by quotationRevision tests and the real-browser/API revision regression.
 *     This suite isolates the legacy inline arithmetic/validation callback.
 *   - Description-only edit                       → 200, no price recalc, invoice sync called
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";
import express from "express";
import cookieParser from "cookie-parser";

/* ──────────────────────────────────────────────────────────────────────────
   Shared mutable state — all reset in beforeEach
   ────────────────────────────────────────────────────────────────────────── */

/** FIFO: each db.select() call pops from the front */
const selectQueue: unknown[][] = [];

type RevisionMutator = Parameters<typeof import("../services/quotationRevision.js").withJobQuoteRevision>[3];
type RevisionContext = Parameters<RevisionMutator>[1];
let revisionContext: RevisionContext;

/** Rows returned by db.update(jobPartsTable)…returning() */
let updatePartReturn: unknown[] = [];

/**
 * Called with the EXACT payload passed to .set() when a quotation row is updated.
 * Asserts catch wrong subtotal / tax_amount / total calculations.
 */
const updateQuotationSpy = vi.fn<(payload: unknown) => void>();

/**
 * Called with the EXACT payload passed to .set() when a quote line item is updated.
 * Asserts catch wrong qty / unit_price / line_total sent to the DB.
 */
const updateLineItemSpy = vi.fn<(payload: unknown) => void>();
const updateLineItemWhereSpy = vi.fn<(predicate: unknown) => void>();

type QuoteLine = {
  id: string;
  sort_order: number;
  description: string;
  qty: string;
  unit_price: string;
  discount: string;
  line_total: string;
};
// Duplicate scenarios read back these rows after applying the actual line write,
// rather than supplying totals that would pass even if the wrong row was updated.
let storedQuoteLines: QuoteLine[] | null = null;

/** Asserts that invoice sync is fired for every valid edit */
const invoiceSyncSpy = vi.fn<(jobId: string, tenantId: string) => Promise<void>>();

/* ──────────────────────────────────────────────────────────────────────────
   Table identity tokens — plain objects used by the update spy to
   distinguish which table is being written.
   ────────────────────────────────────────────────────────────────────────── */
const T = {
  jobPartsTable:             { _tag: "jobPartsTable" },
  jobsTable:                 { _tag: "jobsTable" },
  jobStatusHistoryTable:     { _tag: "jobStatusHistoryTable" },
  jobAssignmentsTable:       { _tag: "jobAssignmentsTable" },
  jobTimeLogsTable:          { _tag: "jobTimeLogsTable" },
  jobPhotosTable:            { _tag: "jobPhotosTable" },
  jobNotesTable:             { _tag: "jobNotesTable" },
  clientsTable:              { _tag: "clientsTable" },
  vehiclesTable:             { _tag: "vehiclesTable" },
  usersTable:                { _tag: "usersTable" },
  tenantsTable:              { _tag: "tenantsTable" },
  quotationsTable:           { _tag: "quotationsTable" },
  quoteLineItemsTable:       { _tag: "quoteLineItemsTable", id: "quoteLineItemsTable.id" },
  quoteAdvancePaymentsTable: { _tag: "quoteAdvancePaymentsTable" },
  catalogItemsTable:         { _tag: "catalogItemsTable" },
  bookingsTable:             { _tag: "bookingsTable" },
  invoicesTable:             { _tag: "invoicesTable" },
  invoiceLineItemsTable:     { _tag: "invoiceLineItemsTable" },
  paymentsTable:             { _tag: "paymentsTable" },
} as const;

/** Chainable drizzle-style query builder, thenable to `result` */
function makeChain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const m of ["from","where","limit","orderBy","leftJoin","on","groupBy","having","set","values"]) {
    obj[m] = () => obj;
  }
  obj.returning = () => Promise.resolve(result);
  obj.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return obj;
}

/* ──────────────────────────────────────────────────────────────────────────
   Module mocks — vi.mock() is hoisted before any import by vitest
   ────────────────────────────────────────────────────────────────────────── */

// Activity bookkeeping is unrelated to part validation and needs the real session table.
vi.mock("../lib/accountActivity.js", () => ({ recordAccountActivity: vi.fn() }));
vi.mock("drizzle-orm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("drizzle-orm")>();
  return {
    ...actual,
    // Keep only the quote-line write predicate inspectable. Other expressions
    // retain their normal behavior; the FIFO fixtures still own select results.
    eq: (column: unknown, value: unknown) => column === T.quoteLineItemsTable.id
      ? { column, value }
      : actual.eq(column as Parameters<typeof actual.eq>[0], value),
  };
});
vi.mock("../services/quotationRevision.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/quotationRevision.js")>();
  return {
    ...actual,
    withJobQuoteRevision: vi.fn(async (_job: string, _tenant: string, _actor: unknown, mutate: RevisionMutator) => {
      const { db } = await import("@workspace/db");
      // The real boundary supplies the locked job and quotation. The callback
      // also re-reads the job for the inspection guard before fetching the part.
      // Keep that read separate from the inline arithmetic fixture responses.
      selectQueue.unshift([revisionContext.job]);
      return mutate(db as unknown as Parameters<RevisionMutator>[0], revisionContext);
    }),
  };
});

vi.mock("@workspace/db", () => {
  const db = {
    select: vi.fn(() => {
      const rows = selectQueue.shift();
      if (!rows) throw new Error("Unexpected select: missing PATCH fixture response");
      return makeChain(rows);
    }),

    /**
     * update() captures the .set() payload so the spies can assert exact values.
     *
     * Chain shape:
     *   db.update(table).set(payload).where(...) → awaited via `then`
     *   db.update(jobPartsTable).set(patch).where(...).returning() → via `returning`
     *
     * Both paths flush through `doResolve()` which calls the appropriate spy.
     */
    update: vi.fn((table: unknown) => {
      const tag = (table as Record<string, string>)._tag ?? "unknown";
      let capturedPayload: unknown;
      let capturedWhere: unknown;

      const doResolve = () => {
        if (tag === "jobPartsTable") {
          return Promise.resolve(updatePartReturn);
        }
        if (tag === "quotationsTable") {
          updateQuotationSpy(capturedPayload);
          return Promise.resolve([]);
        }
        if (tag === "quoteLineItemsTable") {
          updateLineItemSpy(capturedPayload);
          updateLineItemWhereSpy(capturedWhere);
          if (storedQuoteLines) {
            const predicate = capturedWhere as { column: unknown; value: unknown };
            if (predicate?.column !== T.quoteLineItemsTable.id) {
              throw new Error("Expected a quote-line ID predicate");
            }
            for (const line of storedQuoteLines) {
              if (line.id === predicate.value) Object.assign(line, capturedPayload);
            }
          }
          return Promise.resolve([]);
        }
        return Promise.resolve([]);
      };

      const c: Record<string, unknown> = {};
      c.set = (p: unknown) => { capturedPayload = p; return c; };
      c.where = (predicate: unknown) => { capturedWhere = predicate; return c; };
      for (const m of ["limit", "orderBy"]) c[m] = () => c;
      c.returning = () => doResolve();
      c.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
        doResolve().then(resolve, reject);
      return c;
    }),

    insert: vi.fn(() => makeChain([])),
    delete: vi.fn(() => makeChain([])),
  };

  return {
    db,
    ...T,
    sql:     new Proxy({} as Record<string, unknown>, { get: () => () => ({}) }),
    eq:      () => ({}),
    and:     () => ({}),
    or:      () => ({}),
    not:     () => ({}),
    asc:     () => ({}),
    desc:    () => ({}),
    ilike:   () => ({}),
    isNull:  () => ({}),
    inArray: () => ({}),
    gte:     () => ({}),
  };
});

// Pass through real pg-core; stub alias with our identity-token tables
vi.mock("drizzle-orm/pg-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("drizzle-orm/pg-core")>();
  return {
    ...actual,
    alias: (_table: unknown, name: string) => ({ _tag: `alias:${name}` }),
  };
});

// Auth cache — every request is a valid session/tenant/user
const mockTenant = {
  id: "tenant-abc", slug: "demo-workshop", name: "Demo Workshop",
  status: "active", currency: "AED", timezone: "Asia/Dubai", locale: "en",
};
const mockUser = {
  id: "user-xyz", tenant_id: "tenant-abc", role: "advisor",
  email: "test@demo.com", name: "Test User", is_active: true, avatar_url: null,
};
vi.mock("../lib/authCache.js", () => ({
  getCachedTenantBySlug:  vi.fn(() => Promise.resolve(mockTenant)),
  getCachedSessionUserId: vi.fn(() => Promise.resolve("user-xyz")),
  getCachedTenantUser:    vi.fn(() => Promise.resolve(mockUser)),
}));

// Lightweight stubs for services jobs.ts imports at module level
vi.mock("../lib/seqInsert.js", () => ({
  retryOnSeqConflict: vi.fn((fn: () => unknown) => fn()),
  withTenantSeqLock:  vi.fn((_: unknown, fn: () => unknown) => fn()),
}));
vi.mock("../services/sms.js", () => ({
  sendWhatsApp: vi.fn(),
  jobStatusSmsBody: vi.fn(() => ""), NOTIFIABLE_JOB_STATUSES: [],
}));
vi.mock("../lib/objectStorage.js", () => ({
  ObjectStorageService: vi.fn(function (this: Record<string, unknown>) {
    this.getSignedUrl = vi.fn();
    this.uploadFile   = vi.fn();
    this.deleteFile   = vi.fn();
  }),
}));

// invoices.js — provide a no-op router default + the sync spy.
// syncDraftInvoicesForJob does many DB operations (query invoices, query quotation
// status, delete + re-insert line items, recalc totals). Keeping it stubbed avoids
// threading dozens of additional queue entries through every happy-path test while
// still letting us assert it is called with the correct arguments.
vi.mock("./invoices.js", () => {
  const fakeRouter: Record<string, unknown> = {};
  const noop = () => fakeRouter;
  for (const m of ["get","post","patch","put","delete","use"]) fakeRouter[m] = noop;
  const fn = Object.assign(
    (_req: unknown, _res: unknown, next: () => void) => next(),
    fakeRouter,
  );
  return { default: fn, syncDraftInvoicesForJob: invoiceSyncSpy };
});

/* ──────────────────────────────────────────────────────────────────────────
   Build minimal test app — only the jobs router, no Stripe/email/PDF baggage
   ────────────────────────────────────────────────────────────────────────── */
const { tenantMiddleware } = await import("../middleware/requireTenant.js");
const { default: jobsRouter } = await import("./jobs.js");
const { withJobQuoteRevision } = await import("../services/quotationRevision.js");

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use("/jobs", tenantMiddleware, jobsRouter);

/* ──────────────────────────────────────────────────────────────────────────
   Helpers
   ────────────────────────────────────────────────────────────────────────── */
const JOB_ID  = "job-001";
const PART_ID = "part-001";

function patchPart(body: Record<string, unknown>) {
  return request(app)
    .patch(`/jobs/${JOB_ID}/parts/${PART_ID}?tenant=demo-workshop`)
    .set("x-session-token", "test-token")
    .send(body);
}

function fakePart(overrides: Record<string, unknown> = {}) {
  return {
    id:          PART_ID,
    job_id:      JOB_ID,
    tenant_id:   "tenant-abc",
    description: "Oil filter",
    part_number: null,
    qty:         "1.00",
    unit_price:  "50.00",
    line_total:  "50.00",
    sort_order:  1,
    added_by:    null,
    ...overrides,
  };
}

/** Push DB responses for a valid quantity/price edit with a linked mutable quotation. */
function queueDraftQuoteScenario(opts: {
  updatedPart: ReturnType<typeof fakePart>;
  existingPart?: ReturnType<typeof fakePart>;
  quoteUnitPrice?: string;
  quotationId?: string;
  discount?: string;
  taxRate?: string;
  lineTotalAfterUpdate?: string;  // what the "all lines" query returns post-update
  lineDiscount?: string;
  quotationStatus?: string;
}) {
  const {
    updatedPart,
    existingPart  = fakePart(),
    quoteUnitPrice = "50.00",
    quotationId   = "quote-001",
    discount      = "0",
    taxRate        = "5",
    lineTotalAfterUpdate = updatedPart.line_total,
    lineDiscount  = "0",
    quotationStatus = "draft",
  } = opts;

  revisionContext.job.quotation_id = quotationId;
  revisionContext.quote = {
    id: quotationId, discount, tax_rate: taxRate, status: quotationStatus,
  } as RevisionContext["quote"];
  selectQueue.push([existingPart]);           // existing part (line_total pre-calc)
  selectQueue.push([{ quotation_id: quotationId }]);   // job.quotation_id
  selectQueue.push([{
    id: quotationId, discount, tax_rate: taxRate, status: quotationStatus,
  }]);
  selectQueue.push([{
    id: "line-001", sort_order: 1,
    description: "Oil filter",
    unit_price:  quoteUnitPrice,
    discount:    lineDiscount,
    qty:         "1",
    line_total:  (Number(quoteUnitPrice) - Number(lineDiscount)).toFixed(2),
  }]);
  selectQueue.push([{ line_total: lineTotalAfterUpdate }]); // all lines for subtotal
  updatePartReturn = [updatedPart];
}

beforeEach(() => {
  revisionContext = {
    job: { id: JOB_ID, tenant_id: "tenant-abc", type: "service_job", status: "qc", quotation_id: null },
    quote: null,
  } as RevisionContext;
  selectQueue.length = 0;
  updatePartReturn   = [];
  updateQuotationSpy.mockReset();
  updateLineItemSpy.mockReset();
  updateLineItemWhereSpy.mockReset();
  storedQuoteLines = null;
  invoiceSyncSpy.mockReset().mockResolvedValue(undefined);
  vi.mocked(withJobQuoteRevision).mockClear();
});

afterEach(() => {
  // A missing/extra callback query must fail rather than silently skipping sync.
  expect(selectQueue).toEqual([]);
});

/* ══════════════════════════════════════════════════════════════════════════
   Validation boundary tests
   ══════════════════════════════════════════════════════════════════════════ */

describe("PATCH /jobs/:id/parts/:partId — input validation → 400", () => {

  it("rejects NaN qty (non-numeric string)", async () => {
    const res = await patchPart({ qty: "abc" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid quantity/i);
  });

  it("rejects qty = 0 (must be > 0)", async () => {
    const res = await patchPart({ qty: 0 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid quantity/i);
  });

  it("rejects negative qty", async () => {
    const res = await patchPart({ qty: -5 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid quantity/i);
  });

  it("rejects qty > 99,999", async () => {
    const res = await patchPart({ qty: 100_000 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid quantity/i);
  });

  it("rejects qty = 99,999.999 — rounds past limit after toFixed(2)", async () => {
    // 99999.999 → toFixed(2) → "100000.00" → parseFloat → 100000 > 99999
    const res = await patchPart({ qty: 99_999.999 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid quantity/i);
  });

  it("rejects qty as null", async () => {
    const res = await patchPart({ qty: null });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid quantity/i);
  });

  it("rejects qty as junk-suffixed string '2xyz'", async () => {
    const res = await patchPart({ qty: "2xyz" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid quantity/i);
  });

  it("rejects NaN unit_price (non-numeric string)", async () => {
    const res = await patchPart({ unit_price: "xyz" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid unit price/i);
  });

  it("rejects negative unit_price", async () => {
    const res = await patchPart({ unit_price: -0.01 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid unit price/i);
  });

  it("rejects unit_price > 99,999,999", async () => {
    const res = await patchPart({ unit_price: 100_000_000 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid unit price/i);
  });

  it("rejects unit_price as boolean true", async () => {
    const res = await patchPart({ unit_price: true });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid unit price/i);
  });

  it("rejects unit_price as empty string", async () => {
    const res = await patchPart({ unit_price: "" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid unit price/i);
  });
});

/* ══════════════════════════════════════════════════════════════════════════
   Happy-path tests — exact payload & recalc assertions
   ══════════════════════════════════════════════════════════════════════════ */

describe("PATCH /jobs/:id/parts/:partId — valid edits", () => {

  it("returns the updated part and fires invoice sync (no linked quotation)", async () => {
    const updated = fakePart({ qty: "2.00", unit_price: "75.00", line_total: "150.00" });
    selectQueue.push([fakePart()]);               // existing part fetch
    selectQueue.push([{ quotation_id: null }]);   // job row: no quote
    updatePartReturn = [updated];

    const res = await patchPart({ qty: 2, unit_price: 75 });

    expect(res.status).toBe(200);
    expect(res.body.part).toMatchObject({ qty: "2.00", unit_price: "75.00", line_total: "150.00" });
    // No quote → neither quote line nor totals must be written
    expect(updateLineItemSpy).not.toHaveBeenCalled();
    expect(updateQuotationSpy).not.toHaveBeenCalled();
    // Invoice sync must fire for every valid edit
    expect(invoiceSyncSpy).toHaveBeenCalledOnce();
    expect(invoiceSyncSpy).toHaveBeenCalledWith(JOB_ID, "tenant-abc");
  });

  it("accepts qty = 1 (minimum valid value)", async () => {
    const updated = fakePart({ qty: "1.00", unit_price: "10.00", line_total: "10.00" });
    selectQueue.push([fakePart()]);
    selectQueue.push([{ quotation_id: null }]);
    updatePartReturn = [updated];

    const res = await patchPart({ qty: 1, unit_price: 10 });
    expect(res.status).toBe(200);
    expect(res.body.part.qty).toBe("1.00");
    expect(invoiceSyncSpy).toHaveBeenCalledOnce();
  });

  it("accepts unit_price = 0 (zero-cost parts are valid)", async () => {
    const updated = fakePart({ unit_price: "0.00", line_total: "0.00" });
    selectQueue.push([fakePart()]);
    selectQueue.push([{ quotation_id: null }]);
    updatePartReturn = [updated];

    const res = await patchPart({ unit_price: 0 });
    expect(res.status).toBe(200);
    expect(res.body.part.unit_price).toBe("0.00");
    expect(invoiceSyncSpy).toHaveBeenCalledOnce();
  });

  it("accepts qty = 99,999 (upper boundary)", async () => {
    const updated = fakePart({ qty: "99999.00" });
    selectQueue.push([fakePart()]);
    selectQueue.push([{ quotation_id: null }]);
    updatePartReturn = [updated];

    const res = await patchPart({ qty: 99_999 });
    expect(res.status).toBe(200);
    expect(invoiceSyncSpy).toHaveBeenCalledOnce();
  });

  it("accepts unit_price = 99,999,999 (upper boundary)", async () => {
    const updated = fakePart({ unit_price: "99999999.00" });
    selectQueue.push([fakePart()]);
    selectQueue.push([{ quotation_id: null }]);
    updatePartReturn = [updated];

    const res = await patchPart({ unit_price: 99_999_999 });
    expect(res.status).toBe(200);
    expect(invoiceSyncSpy).toHaveBeenCalledOnce();
  });

  it("accepts a description-only edit: no price recalc, invoice sync still fires", async () => {
    // No existing-part or quotation lookups (qty/price not in patch)
    updatePartReturn = [fakePart({ description: "Synthetic oil filter" })];

    const res = await patchPart({ description: "Synthetic oil filter" });
    expect(res.status).toBe(200);
    expect(res.body.part.description).toBe("Synthetic oil filter");
    expect(updateLineItemSpy).not.toHaveBeenCalled();
    expect(updateQuotationSpy).not.toHaveBeenCalled();
    expect(invoiceSyncSpy).toHaveBeenCalledOnce();
  });

  it("writes exact quote-line payload and totals for a draft quotation (no discount)", async () => {
    // qty 3 × price 100 → line_total 300; taxRate 5% → tax 15 → total 315
    const updated = fakePart({ qty: "3.00", unit_price: "100.00", line_total: "300.00" });
    queueDraftQuoteScenario({ updatedPart: updated, lineTotalAfterUpdate: "300.00" });

    const res = await patchPart({ qty: 3, unit_price: 100 });

    expect(res.status).toBe(200);

    // Quote LINE item must be written with the correct new figures
    expect(updateLineItemSpy).toHaveBeenCalledOnce();
    expect(updateLineItemSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        qty:        "3",
        unit_price: "100.00",
        line_total: "300.00",   // (3 × 100) − 0 line-discount
      }),
    );

    // Quotation TOTALS must reflect the new subtotal, 5% tax, and grand total
    expect(updateQuotationSpy).toHaveBeenCalledOnce();
    expect(updateQuotationSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        subtotal:   "300.00",
        tax_amount: "15.00",   // 300 × 0.05
        total:      "315.00",  // 300 + 15
      }),
    );

    expect(invoiceSyncSpy).toHaveBeenCalledOnce();
    expect(invoiceSyncSpy).toHaveBeenCalledWith(JOB_ID, "tenant-abc");
  });

  it("writes exact totals when the quotation has a header discount and non-default tax rate", async () => {
    // qty 2 × price 100 → line_total 200
    // Header discount 50, taxRate 10% → taxable 150 → tax 15 → total 165
    const updated = fakePart({ qty: "2.00", unit_price: "100.00", line_total: "200.00" });
    queueDraftQuoteScenario({
      updatedPart:         updated,
      discount:            "50",
      taxRate:              "10",
      lineTotalAfterUpdate: "200.00",
    });

    const res = await patchPart({ qty: 2, unit_price: 100 });

    expect(res.status).toBe(200);
    expect(updateLineItemSpy).toHaveBeenCalledWith(
      expect.objectContaining({ qty: "2", unit_price: "100.00", line_total: "200.00" }),
    );
    expect(updateQuotationSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        subtotal:   "200.00",   // sum of line totals
        tax_amount: "15.00",    // (200 − 50) × 0.10
        total:      "165.00",   // 150 + 15
      }),
    );
    expect(invoiceSyncSpy).toHaveBeenCalledOnce();
  });

  it.each([
    { position: "first", index: 0, status: "draft", lineTotal: "120.00", subtotal: "470.00", tax: "34.50", total: "494.50" },
    { position: "middle", index: 1, status: "sent", lineTotal: "114.00", subtotal: "400.00", tax: "29.25", total: "419.25" },
    { position: "last", index: 2, status: "draft", lineTotal: "108.00", subtotal: "310.00", tax: "22.50", total: "322.50" },
  ])("updates only the $position duplicate-description line, using its own discount", async ({
    index, status, lineTotal, subtotal, tax, total,
  }) => {
    // Non-contiguous sort orders deliberately differ between parts and lines:
    // identity is the ordinal among matching descriptions, not sort_order equality.
    const candidates: QuoteLine[] = [
      { id: "line-first", sort_order: 2, description: "Oil filter", qty: "1", unit_price: "50.00", discount: "1.00", line_total: "49.00" },
      { id: "line-middle", sort_order: 6, description: "Oil filter", qty: "2", unit_price: "60.00", discount: "7.00", line_total: "113.00" },
      { id: "line-last", sort_order: 10, description: "Oil filter", qty: "3", unit_price: "70.00", discount: "13.00", line_total: "197.00" },
    ];
    storedQuoteLines = [
      candidates[0]!,
      { id: "line-unrelated", sort_order: 4, description: "Labour", qty: "1", unit_price: "40.00", discount: "0", line_total: "40.00" },
      candidates[1]!,
      candidates[2]!,
    ];
    const before = structuredClone(storedQuoteLines);
    const target = candidates[index]!;
    const sameDescParts = [1, 5, 9].map((sort_order, partIndex) =>
      fakePart({ id: partIndex === index ? PART_ID : `sibling-part-${partIndex}`, sort_order }),
    );
    const updated = fakePart({
      sort_order: sameDescParts[index]!.sort_order,
      qty: "4.00", unit_price: "30.25", line_total: "121.00",
    });
    const quote = { id: "quote-duplicates", discount: "10.00", tax_rate: "7.5", status };
    revisionContext.job.quotation_id = quote.id;
    revisionContext.quote = quote as RevisionContext["quote"];
    selectQueue.push(
      [sameDescParts[index]!],
      [{ quotation_id: quote.id }],
      [quote],
      candidates,
      sameDescParts,
      storedQuoteLines,
    );
    updatePartReturn = [updated];

    const res = await patchPart({ qty: 4, unit_price: 30.25 });

    expect(res.status).toBe(200);
    expect(res.body.part).toEqual(updated);
    expect(updateLineItemWhereSpy).toHaveBeenCalledExactlyOnceWith({
      column: T.quoteLineItemsTable.id, value: target.id,
    });
    const expectedPayload = { qty: "4", unit_price: "30.25", line_total: lineTotal };
    expect(updateLineItemSpy).toHaveBeenCalledExactlyOnceWith(expectedPayload);
    expect(storedQuoteLines).toEqual(before.map(line =>
      line.id === target.id ? { ...line, ...expectedPayload } : line,
    ));
    // Subtotal includes both untouched duplicate siblings and unrelated labour.
    // Apply the header discount of 10, then 7.5% tax.
    expect(updateQuotationSpy).toHaveBeenCalledExactlyOnceWith({
      subtotal, tax_amount: tax, total, updated_at: expect.any(Date),
    });
    expect(withJobQuoteRevision).toHaveBeenCalledExactlyOnceWith(
      JOB_ID, "tenant-abc", "user-xyz", expect.any(Function),
    );
    expect(invoiceSyncSpy).toHaveBeenCalledExactlyOnceWith(JOB_ID, "tenant-abc");
  });

  it.each([
    { quotationStatus: "draft", partPrice: "0.00", partTotal: "0.00" },
    { quotationStatus: "draft", partPrice: "50.00", partTotal: "166.50" },
    { quotationStatus: "sent", partPrice: "0.00", partTotal: "0.00" },
    { quotationStatus: "sent", partPrice: "50.00", partTotal: "166.50" },
  ])("preserves the $quotationStatus quote price on a quantity-only edit when the part price is $partPrice", async ({
    quotationStatus, partPrice, partTotal,
  }) => {
    // The inspection part and quote intentionally disagree on price.
    // Only qty is sent: the quote keeps 19.99, not the returned part price.
    // 3.33 × 19.99 − 1.11 = 65.4567 → 65.46.
    // (65.46 − 5.12) × 7.5% = 4.5255 → 4.53; total = 64.87.
    const existing = fakePart({ unit_price: partPrice, line_total: partPrice });
    const updated = fakePart({ qty: "3.33", unit_price: partPrice, line_total: partTotal });
    queueDraftQuoteScenario({
      existingPart: existing,
      updatedPart: updated,
      quotationStatus,
      quoteUnitPrice: "19.99",
      lineDiscount: "1.11",
      lineTotalAfterUpdate: "65.46",
      discount: "5.12",
      taxRate: "7.5",
    });

    const res = await patchPart({ qty: 3.33 });

    expect(res.status).toBe(200);
    expect(res.body.part).toEqual(updated);
    expect(updateLineItemSpy).toHaveBeenCalledExactlyOnceWith({
      qty: "3.33", unit_price: "19.99", line_total: "65.46",
    });
    expect(updateQuotationSpy).toHaveBeenCalledExactlyOnceWith({
      subtotal: "65.46", tax_amount: "4.53", total: "64.87", updated_at: expect.any(Date),
    });
    expect(invoiceSyncSpy).toHaveBeenCalledExactlyOnceWith(JOB_ID, "tenant-abc");
  });

  it("replaces the quoted price on an explicit price edit and rounds after discounts before applying tax", async () => {
    // 3.33 × 19.99 − 1.11 = 65.4567 → 65.46.
    // (65.46 − 5.12) × 7.5% = 4.5255 → 4.53; total = 64.87.
    const updated = fakePart({ qty: "3.33", unit_price: "19.99", line_total: "66.57" });
    queueDraftQuoteScenario({
      existingPart: fakePart({ unit_price: "0.00", line_total: "0.00" }),
      updatedPart: updated,
      quoteUnitPrice: "79.95",
      lineDiscount: "1.11",
      lineTotalAfterUpdate: "65.46",
      discount: "5.12",
      taxRate: "7.5",
    });

    const res = await patchPart({ qty: 3.33, unit_price: 19.99 });

    expect(res.status).toBe(200);
    expect(updateLineItemSpy).toHaveBeenCalledExactlyOnceWith({
      qty: "3.33", unit_price: "19.99", line_total: "65.46",
    });
    expect(updateQuotationSpy).toHaveBeenCalledExactlyOnceWith({
      subtotal: "65.46", tax_amount: "4.53", total: "64.87", updated_at: expect.any(Date),
    });
    expect(invoiceSyncSpy).toHaveBeenCalledExactlyOnceWith(JOB_ID, "tenant-abc");
  });

  it("recalculates a 'sent' quotation (mutable before customer approval)", async () => {
    // sent = still mutable, same recalc path as draft
    const updated = fakePart({ qty: "2.00", unit_price: "60.00", line_total: "120.00" });
    queueDraftQuoteScenario({
      updatedPart:         updated,
      quotationStatus:     "sent",
      lineTotalAfterUpdate: "120.00",
    });

    const res = await patchPart({ qty: 2, unit_price: 60 });

    expect(res.status).toBe(200);
    expect(updateLineItemSpy).toHaveBeenCalledOnce();
    expect(updateLineItemSpy).toHaveBeenCalledWith(
      expect.objectContaining({ qty: "2", unit_price: "60.00", line_total: "120.00" }),
    );
    expect(updateQuotationSpy).toHaveBeenCalledOnce();
    expect(updateQuotationSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        subtotal:   "120.00",
        tax_amount: "6.00",    // 120 × 0.05
        total:      "126.00",
      }),
    );
    expect(invoiceSyncSpy).toHaveBeenCalledOnce();
  });

  it("delegates approval invalidation to the revision boundary, separate from inline arithmetic", async () => {
    // Isolate the inline callback: the real boundary owns permission checks,
    // approval invalidation and the final synchronization of approved quotes.
    const updated = fakePart({ qty: "2.00", unit_price: "80.00", line_total: "160.00" });
    revisionContext.job.quotation_id = "quote-approved";
    revisionContext.quote = {
      id: "quote-approved", discount: "0", tax_rate: "5", status: "approved",
    } as RevisionContext["quote"];
    selectQueue.push([fakePart()]);
    selectQueue.push([{ quotation_id: "quote-approved" }]);
    selectQueue.push([{ id: "quote-approved", discount: "0", tax_rate: "5", status: "approved" }]);
    updatePartReturn = [updated];

    const res = await patchPart({ qty: 2, unit_price: 80 });

    expect(res.status).toBe(200);
    expect(withJobQuoteRevision).toHaveBeenCalledExactlyOnceWith(
      JOB_ID, "tenant-abc", "user-xyz", expect.any(Function),
    );
    expect(updateLineItemSpy).not.toHaveBeenCalled();
    expect(updateQuotationSpy).not.toHaveBeenCalled();
    // Invoice sync must still run (draft invoices will mirror job parts instead)
    expect(invoiceSyncSpy).toHaveBeenCalledOnce();
    expect(invoiceSyncSpy).toHaveBeenCalledWith(JOB_ID, "tenant-abc");
  });

  it("does NOT mutate a rejected quotation — invoice sync still fires", async () => {
    const updated = fakePart({ qty: "1.00", unit_price: "20.00", line_total: "20.00" });
    revisionContext.job.quotation_id = "quote-rejected";
    revisionContext.quote = {
      id: "quote-rejected", discount: "0", tax_rate: "5", status: "rejected",
    } as RevisionContext["quote"];
    selectQueue.push([fakePart()]);
    selectQueue.push([{ quotation_id: "quote-rejected" }]);
    selectQueue.push([{ id: "quote-rejected", discount: "0", tax_rate: "5", status: "rejected" }]);
    updatePartReturn = [updated];

    const res = await patchPart({ qty: 1, unit_price: 20 });

    expect(res.status).toBe(200);
    expect(withJobQuoteRevision).toHaveBeenCalledExactlyOnceWith(
      JOB_ID, "tenant-abc", "user-xyz", expect.any(Function),
    );
    expect(updateLineItemSpy).not.toHaveBeenCalled();
    expect(updateQuotationSpy).not.toHaveBeenCalled();
    expect(invoiceSyncSpy).toHaveBeenCalledOnce();
    expect(invoiceSyncSpy).toHaveBeenCalledWith(JOB_ID, "tenant-abc");
  });
});
