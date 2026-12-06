import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const lighthouseRequire = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(lighthouseRequire.resolve("puppeteer-core"));

// Fictional browser-only fixtures. Server rules are covered by the API Job Card flow integration test.
const JOB = "11111111-1111-4111-8111-111111111111", BOOKING = "33333333-3333-4333-8333-333333333333";
async function fixturePage(browser, state) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewport({ width: 1360, height: 950 });
  await page.evaluateOnNewDocument(({ state, JOB, BOOKING }) => {
    localStorage.setItem("ceeda_session", JSON.stringify({ sessionToken: "fictional", tenantId: "fixture",
      tenantSlug: "demo-workshop", role: state.sessionRole ?? "owner", name: "Flow tester", email: "flow@example.invalid" }));
    if (state.sent) sessionStorage.setItem("fixture_dispatched", "true");
    const job = { id: JOB, ref: "JC-FIXTURE", type: "service_job", status: state.jobStatus ?? "new", priority: "normal",
      client_name: "Fictional Customer", technician_id: state.technician ?? null, bay: state.bay ?? null, vin: "VIN", mileage_in: "100" };
    if (sessionStorage.getItem("fixture_work_started")) job.status = "in_progress";
    if (sessionStorage.getItem("fixture_inspection_manual")) state.inspectionWorkflow = "manual";
    state.inspectionSummary = sessionStorage.getItem("fixture_inspection_summary") ?? state.inspectionSummary ?? null;
    window.__acceptInspection = () => { state.inspectionWorkflow = "in_progress"; };
    window.__submitInspection = () => { job.status = "qc"; state.inspectionWorkflow = "submitted"; };
    window.__approveQuotation = () => { state.quotation.status = "approved"; };
    window.__startTechnicianWork = () => {
      job.status = "in_progress";
      sessionStorage.setItem("fixture_work_started", new Date().toISOString());
    };
    window.fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.url, location.origin);
      let result = { data: [], rows: [], items: [], total: 0, unread: 0 };
      if (url.pathname === `/api/jobs/${JOB}/inspection-summary/ai`) {
        window.__inspectionAiRequests = [...(window.__inspectionAiRequests ?? []), JSON.parse(init.body)];
        if (window.__inspectionAiFailure) return new Response(JSON.stringify({ error: "AI temporarily unavailable" }), { status: 503, headers: { "Content-Type": "application/json" } });
        result = { summary: "Inspection indicates worn front brake pads; replacement is recommended." };
      } else if (url.pathname === `/api/jobs/${JOB}/inspection-summary` && init?.method === "PUT") {
        const { summary } = JSON.parse(init.body);
        window.__savedInspectionSummary = summary;
        state.inspectionSummary = summary;
        sessionStorage.setItem("fixture_inspection_summary", summary);
        result = { summary };
      } else if (url.pathname === `/api/jobs/${JOB}/inspection/submit` && init?.method === "POST") {
        window.__submittedInspection = JSON.parse(init.body);
        state.inspectionSummary = window.__submittedInspection.findings;
        window.__submitInspection();
        result = { job };
      } else if (url.pathname === "/api/settings/catalog") {
        result = { items: state.catalog ?? [] };
      } else if (url.pathname === `/api/jobs/${JOB}/parts` && init?.method === "POST") {
        if (window.__partFailure) return new Response(JSON.stringify({ error: "Save temporarily unavailable" }), { status: 503, headers: { "Content-Type": "application/json" } });
        const body = JSON.parse(init.body);
        window.__partRequests = [...(window.__partRequests ?? []), body];
        const part = { ...body, id: `part-${window.__partRequests.length}`, total: String(Number(body.qty) * Number(body.unit_price)) };
        state.parts = [...(state.parts ?? []), part];
        window.__slowItemDetail = state.slowItemDetailAfterSave;
        result = { part };
      } else if (url.pathname === `/api/jobs/${JOB}/inspection/override` && init?.method === "POST") {
        window.__inspectionOverrideRequests = [...(window.__inspectionOverrideRequests ?? []), JSON.parse(init.body)];
        if (window.__overrideFailure) return new Response(JSON.stringify({ error: "Inspection has already changed" }), { status: 409, headers: { "Content-Type": "application/json" } });
        sessionStorage.setItem("fixture_inspection_manual", "true");
        state.inspectionWorkflow = "manual";
        result = { job };
      } else if (url.pathname === `/api/jobs/${JOB}/dispatch-work` && init?.method === "POST") {
        sessionStorage.setItem("fixture_dispatched", "true");
        result = { workDispatch: { sent_at: new Date().toISOString(), sent_by: "owner" } };
      } else if (url.pathname === `/api/jobs/${JOB}/status` && init?.method === "POST") {
        const body = JSON.parse(init.body);
        window.__forceRequests = [...(window.__forceRequests ?? []), body];
        if (window.__forceFailure) return new Response(JSON.stringify({ error: "Fixture start was refused" }), { status: 409, headers: { "Content-Type": "application/json" } });
        if (body.status === "qc") {
          job.status = "qc";
          job.quotation_id = "44444444-4444-4444-8444-444444444444";
          state.quotation = { id: job.quotation_id, ref: "QT-FIXTURE", status: "draft", total: "100", subtotal: "100" };
          window.__slowEstimationDetail = true;
          result = { job, quotation: state.quotation };
        } else {
          window.__startTechnicianWork();
          result = { job };
        }
      } else if (url.pathname === "/api/quotations/44444444-4444-4444-8444-444444444444")
        result = { quotation: { ...state.quotation, id: "44444444-4444-4444-8444-444444444444", created_at: new Date().toISOString(), total: "100", subtotal: "100" },
          linkedJobId: JOB, lineItems: [], advancePayments: [], approvalChanges: [], totalPaid: 0, balance: 100 };
      else if (url.pathname.endsWith("/sent-history")) result = [];
      else if (url.pathname === `/api/bookings/${BOOKING}/status` && init?.method === "POST")
        result = { booking: { id: BOOKING, status: "checked_in" }, job };
      else if (url.pathname === `/api/bookings/${BOOKING}`)
        result = { booking: { id: BOOKING, ref: "BK-FIXTURE", status: "confirmed", scheduled_at: new Date().toISOString(), booking_type: "service_job", client_name: "Fictional Customer" }, activity: [] };
      else if (url.pathname === `/api/jobs/${JOB}/check-in`) result = { record: null };
      else if (url.pathname.startsWith("/api/job-reports/")) {
        const context = { job_id: JOB, job_ref: job.ref, job_type: "service_job", job_status: "completed", vehicle: "", vin: "", plate: "",
          customer_name: "Fictional Customer", technician_name: "Technician", workshop_name: "Fixture" };
        const body = { tasks: [], parts: [], inspections: [], findings: [], photos: [], comments: "Done" };
        result = { context, defaults: body, catalog: [], history: [], can_edit: false, can_review: true, can_share: false,
          report: { id: "22222222-2222-4222-8222-222222222222", revision: 1, version: 1, status: "submitted", context, body } };
      } else if (url.pathname === `/api/jobs/${JOB}`) {
        // Hold background refresh to reproduce the original 50-second detail delay.
        if (window.__slowEstimationDetail || window.__slowItemDetail) await new Promise(resolve => setTimeout(resolve, 50_000));
        result = {
        job: { ...job, technician_stage: ["on_hold", "qc"].includes(job.status) ? "on_hold" : job.status },
        inspectionSummary: state.inspectionSummary, inspection_status: job.status === "qc" ? "submitted" : state.inspectionWorkflow === "in_progress" ? "running" : "not_started",
        read_only: false, inspection_locked: false,
        parts: state.parts ?? [], photos: [], statusHistory: [], assignments: [], inspectionWorkflow: state.inspectionWorkflow ?? (job.status === "qc" ? "submitted" : "awaiting_acceptance"),
        timeLogs: sessionStorage.getItem("fixture_work_started") ? [{ id: "work-log", started_at: sessionStorage.getItem("fixture_work_started"), ended_at: null, notes: "Work started — automatic time log" }] : [],
        workDispatch: sessionStorage.getItem("fixture_dispatched") ? { sent_at: "2026-12-03T00:00:00Z" } : null, totalMinutes: 0,
        quotation: state.quotation ?? null, invoices: [], techNotes: state.jobStatus === "on_hold" ? [{ id: "finding", note: "Inspect brakes", type: "note" }] : [],
        reportNotes: [], checkIn: state.jobStatus ? { note: "{}" } : null,
      };
      }
      return new Response(JSON.stringify(result), { headers: { "Content-Type": "application/json" } });
    };
  }, { state, JOB, BOOKING });
  return { page, errors };
}
const text = page => page.evaluate(() => document.body.innerText);

test("admin inspection AI draft is editable, saved explicitly and retained after reload", { timeout: 45_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const { page, errors } = await fixturePage(browser, {
      jobStatus: "on_hold", technician: "technician", bay: "Bay 1", inspectionWorkflow: "manual", sessionRole: "admin",
      parts: [{ id: "pads", description: "Front brake pads", qty: "1", unit_price: "100", line_total: "100" }],
    });
    page.on("dialog", dialog => dialog.accept());
    await page.goto(`http://localhost:80/jobs/${JOB}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    await (await page.waitForSelector("xpath/.//*[@role='tab' and normalize-space(.)='Inspection']")).click();
    await page.click('[data-testid="button-inspection-ai"]');
    await page.waitForFunction(() => document.querySelector('[aria-label="Inspection summary"]')?.value.includes("replacement is recommended"));
    assert.equal(await page.evaluate(() => window.__savedInspectionSummary), undefined);
    await page.type('[aria-label="Inspection summary"]', " Customer requested review.");
    await page.evaluate(() => { window.__inspectionAiFailure = true; });
    await page.click('[data-testid="button-inspection-ai"]');
    await page.waitForFunction(() => document.body.innerText.includes("AI temporarily unavailable"));
    assert.match(await page.$eval('[aria-label="Inspection summary"]', el => el.value), /Customer requested review/);
    await (await page.waitForSelector("xpath/.//button[normalize-space(.)='Save inspection note']")).click();
    await page.waitForFunction(() => window.__savedInspectionSummary?.includes("Customer requested review"));
    const saved = await page.evaluate(() => window.__savedInspectionSummary);
    await page.reload({ waitUntil: "networkidle0" });
    await (await page.waitForSelector("xpath/.//*[@role='tab' and normalize-space(.)='Inspection']")).click();
    assert.equal(await page.$eval('[aria-label="Inspection summary"]', el => el.value), saved);
    if (process.env.INSPECTION_SCREENSHOT_DIR) {
      const { mkdir } = await import("node:fs/promises");
      await mkdir(process.env.INSPECTION_SCREENSHOT_DIR, { recursive: true });
      await (await page.waitForSelector('[data-testid="inspection-summary"]')).screenshot({ path: `${process.env.INSPECTION_SCREENSHOT_DIR}/admin-ai-note.png` });
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("technician can write inspection findings with AI, edit them and submit the reviewed text", { timeout: 45_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const { page, errors } = await fixturePage(browser, {
      jobStatus: "on_hold", technician: "technician", bay: "Bay 1", inspectionWorkflow: "in_progress", sessionRole: "technician",
      parts: [{ id: "pads", description: "Front brake pads", qty: "1" }],
    });
    await page.goto(`http://localhost:80/jobs/${JOB}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    await (await page.waitForSelector("xpath/.//button[normalize-space(.)='Stop & submit findings']")).click();
    await page.click('[role="dialog"] [data-testid="button-inspection-ai"]');
    await page.waitForFunction(() => document.querySelector('[aria-label="Inspection findings"]')?.value.includes("replacement is recommended"));
    await page.type('[aria-label="Inspection findings"]', " Check disc condition during repair.");
    await page.type('[data-testid="input-estimated-hours"]', "1.5");
    if (process.env.INSPECTION_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.INSPECTION_SCREENSHOT_DIR}/technician-ai-note.png`, fullPage: true });
    await (await page.waitForSelector("xpath/.//button[normalize-space(.)='Stop timer & submit']")).click();
    await page.waitForFunction(() => window.__submittedInspection?.findings.includes("Check disc condition"));
    assert.equal(await page.evaluate(() => window.__submittedInspection.estimated_hours), 1.5);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("saved service appears immediately despite a slow detail refresh; failed saves keep the form", { timeout: 45_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const { page, errors } = await fixturePage(browser, {
      jobStatus: "on_hold", technician: "technician", bay: "Bay 1", inspectionWorkflow: "manual", sessionRole: "admin", slowItemDetailAfterSave: true,
    });
    await page.goto(`http://localhost:80/jobs/${JOB}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    await (await page.waitForSelector("xpath/.//*[@role='tab' and normalize-space(.)='Inspection']")).click();
    await (await page.waitForSelector("xpath/.//button[.//p[normalize-space(.)='Add Service']]")).click();
    await page.type('[data-testid="input-service-description"]', "Custom brake service");
    await page.keyboard.press("Escape");
    await page.type("#item-service-price", "100");
    await page.evaluate(() => { window.__partFailure = true; });
    await (await page.waitForSelector("xpath/.//button[normalize-space(.)='Add service']")).click();
    await page.waitForFunction(() => document.body.innerText.includes("Failed to add service"));
    assert.equal(await page.$eval('[data-testid="input-service-description"]', el => el.value), "Custom brake service");
    assert.equal(await page.$('[data-testid="inspection-items-table"]'), null, "No unsaved row is shown on a failed save");
    await page.evaluate(() => { window.__partFailure = false; });
    await page.waitForFunction(() => !document.querySelector('[data-sonner-toast]'), { timeout: 10_000 });
    const start = Date.now();
    await (await page.waitForSelector("xpath/.//button[normalize-space(.)='Add service']")).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="inspection-items-table"]')?.innerText.includes("Custom brake service"), { timeout: 8_000 });
    assert.ok(Date.now() - start < 8_000, "Confirmed row does not wait for the 50-second background request");
    assert.equal(await page.$('[data-testid="add-service-form"]'), null);
    assert.equal(await page.evaluate(() => window.__partRequests.length), 1);
    assert.deepEqual(errors, []);
    if (process.env.INSPECTION_SCREENSHOT_DIR) {
      const { mkdir } = await import("node:fs/promises");
      await mkdir(process.env.INSPECTION_SCREENSHOT_DIR, { recursive: true });
      await (await page.waitForSelector('[data-testid="inspection-items-table"]')).screenshot({ path: `${process.env.INSPECTION_SCREENSHOT_DIR}/service-saved-immediately.png` });
    }
  } finally { await browser.close(); }
});

test("service and parts forms match, show editable prices and save the entered prices", { timeout: 60_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const { page, errors } = await fixturePage(browser, {
      jobStatus: "on_hold", technician: "technician", bay: "Bay 1", inspectionWorkflow: "manual", sessionRole: "admin",
      catalog: [
        { id: "service", name: "Brake inspection labour", sku: "LAB-10", type: "labour", unit_price: "200", is_active: true },
        { id: "part", name: "Brake pads", sku: "BP-10", type: "part", unit_price: "50", is_active: true },
      ],
    });
    await page.goto(`http://localhost:80/jobs/${JOB}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    await (await page.waitForSelector("xpath/.//*[@role='tab' and normalize-space(.)='Inspection']")).click();
    const layouts = [];
    for (const [index, kind, title, name, price, sku] of [
      [0, "service", "Add Service", "Brake inspection labour", "245", "LAB-10"],
      [1, "part", "Add Parts", "Brake pads", "40", "BP-10"],
    ]) {
      await (await page.waitForSelector(`xpath/.//button[.//p[normalize-space(.)='${title}']]`)).click();
      const input = `[data-testid="input-${kind}-description"]`;
      await page.click(input);
      await page.type(input, name);
      await (await page.waitForSelector(`xpath/.//*[@role='option'][.//span[normalize-space(.)='${name}']]`)).click();
      assert.equal(await page.$eval(`#item-${kind}-price`, el => el.value), index === 0 ? "200" : "50");
      await page.$eval(`#item-${kind}-price`, el => { el.focus(); el.select(); });
      await page.keyboard.type(String(price));
      await page.$eval(`#item-${kind}-qty`, el => { el.focus(); el.select(); });
      await page.keyboard.type("2");
      layouts.push(await page.$eval(`[data-testid="add-${kind}-form"]`, el => ({
        grid: el.querySelector(".grid").className,
        types: [...el.querySelectorAll("input")].map(input => input.type),
        labels: [...el.querySelectorAll("label")].map(label => label.textContent.replace(/Service|Part/, "Item")),
      })));
      assert.match(await page.$eval(`[data-testid="add-${kind}-form"]`, el => el.innerText), index === 0 ? /AED 490\.00/ : /AED 80\.00/);
      await page.waitForFunction(() => !document.querySelector('[data-sonner-toast]'), { timeout: 10_000 });
      if (process.env.INSPECTION_SCREENSHOT_DIR) {
        const { mkdir } = await import("node:fs/promises");
        await mkdir(process.env.INSPECTION_SCREENSHOT_DIR, { recursive: true });
        await (await page.waitForSelector(`[data-testid="add-${kind}-form"]`)).screenshot({ path: `${process.env.INSPECTION_SCREENSHOT_DIR}/${kind}-priced-form.png` });
      }
      await page.setViewport({ width: 390, height: 844 });
      assert.equal(await page.$eval(`[data-testid="add-${kind}-form"]`, el => el.scrollWidth <= el.clientWidth), true);
      await page.setViewport({ width: 1360, height: 950 });
      await (await page.waitForSelector(`xpath/.//button[normalize-space(.)='Add ${kind}']`)).click();
      await page.waitForFunction(count => window.__partRequests?.length === count, {}, Number(index) + 1);
      const saved = await page.evaluate(index => window.__partRequests[index], index);
      assert.deepEqual(saved, { description: name, qty: "2", unit_price: price, part_number: sku, catalog_item_id: kind });
      await page.waitForFunction(kind => !document.querySelector(`[data-testid="add-${kind}-form"]`), {}, kind);
      const table = await page.$eval('[data-testid="inspection-items-table"]', el => el.innerText);
      assert.match(table, /Unit price/);
      assert.match(table, index === 0 ? /AED 245\.00/ : /AED 40\.00/);
    }
    assert.deepEqual(layouts[0], layouts[1], "Both forms use identical grid, input types and label structure");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("admin inspection parts dropdown searches active parts and consumables and saves catalog or custom items", { timeout: 45_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const { page, errors } = await fixturePage(browser, {
      jobStatus: "on_hold", technician: "technician", bay: "Bay 1", inspectionWorkflow: "manual", sessionRole: "admin",
      catalog: [
        { id: "filter", name: "Engine Air Filter", sku: "AF-123", type: "part", unit_price: "75.50", is_active: true },
        { id: "cleaner", name: "Brake Cleaner", sku: "BC-1", type: "consumable", unit_price: "15", is_active: true },
        { id: "labour", name: "Labour Only", type: "labour", unit_price: "100", is_active: true },
        { id: "inactive", name: "Inactive Filter", type: "part", unit_price: "20", is_active: false },
      ],
    });
    await page.goto(`http://localhost:80/jobs/${JOB}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    await (await page.waitForSelector("xpath/.//*[@role='tab' and normalize-space(.)='Inspection']")).click();
    const openParts = async () => {
      await (await page.waitForSelector("xpath/.//button[.//p[normalize-space(.)='Add Parts']]")).click();
      await page.click('[data-testid="input-part-description"]');
    };
    await openParts();
    await page.waitForSelector("xpath/.//*[@role='option'][.//span[normalize-space(.)='Engine Air Filter']]");
    assert.ok(await page.$("xpath/.//*[@role='option'][.//span[normalize-space(.)='Brake Cleaner']]"));
    assert.equal(await page.$("xpath/.//*[@role='option'][.//span[normalize-space(.)='Labour Only']]"), null);
    assert.equal(await page.$("xpath/.//*[@role='option'][.//span[normalize-space(.)='Inactive Filter']]"), null);
    await page.type('[data-testid="input-part-description"]', "AF-123");
    if (process.env.INSPECTION_SCREENSHOT_DIR) {
      const { mkdir } = await import("node:fs/promises");
      await mkdir(process.env.INSPECTION_SCREENSHOT_DIR, { recursive: true });
      await page.waitForSelector("xpath/.//*[@role='option'][.//span[normalize-space(.)='Engine Air Filter']]");
      await page.screenshot({ path: `${process.env.INSPECTION_SCREENSHOT_DIR}/parts-dropdown.png`, fullPage: true });
    }
    await (await page.waitForSelector("xpath/.//*[@role='option'][.//span[normalize-space(.)='Engine Air Filter']]")).click();
    assert.equal(await page.$eval('[data-testid="input-part-description"]', el => el.value), "Engine Air Filter");
    assert.ok(await page.$('input[value="75.50"]'));
    await (await page.waitForSelector("xpath/.//button[normalize-space(.)='Add part']")).click();
    await page.waitForFunction(() => window.__partRequests?.length === 1);
    assert.deepEqual(await page.evaluate(() => window.__partRequests[0]), {
      description: "Engine Air Filter", qty: "1", unit_price: "75.50", part_number: "AF-123", catalog_item_id: "filter",
    });
    await page.waitForFunction(() => !document.querySelector('[data-testid="input-part-description"]'));
    await openParts();
    await page.type('[data-testid="input-part-description"]', "Custom gasket");
    await page.waitForFunction(() => document.body.innerText.includes("No catalog items match"));
    await page.keyboard.press("Escape");
    const price = await page.waitForSelector('input[type="number"][placeholder="0.00"]');
    await price.type("25");
    await (await page.waitForSelector("xpath/.//button[normalize-space(.)='Add part']")).click();
    await page.waitForFunction(() => window.__partRequests?.length === 2);
    assert.deepEqual(await page.evaluate(() => window.__partRequests[1]), {
      description: "Custom gasket", qty: "1", unit_price: "25", part_number: "",
    });
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("inspection waits for acceptance and completion, then reveals items without a reload", { timeout: 45_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const { page, errors } = await fixturePage(browser, { jobStatus: "on_hold", technician: "technician", bay: "Bay 1" });
    await page.goto(`http://localhost:80/jobs/${JOB}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    await page.waitForSelector('[data-testid="inspection-waiting"]');
    assert.match(await text(page), /Waiting for technician to accept the job/);
    assert.equal(await page.$eval('[data-testid="inspection-step-1"]', el => el.dataset.state), "current");
    assert.equal(await page.$eval('[data-testid="inspection-step-2"]', el => el.dataset.state), "pending");
    const inspection = await page.waitForSelector("xpath/.//*[@role='tab' and normalize-space(.)='Inspection']");
    await inspection.click();
    assert.doesNotMatch(await text(page), /Add Service|Add Parts|Move to Estimation/);
    assert.equal(await page.$$eval('[data-testid="inspection-waiting"] .motion-safe\\:animate-bounce', elements => elements.length), 3);
    await page.evaluate(() => window.__acceptInspection());
    await page.waitForFunction(() => document.body.innerText.includes("Waiting for technician to complete inspection"), { timeout: 8_000 });
    assert.equal(await page.$eval('[data-testid="inspection-step-1"]', el => el.dataset.state), "complete");
    assert.equal(await page.$eval('[data-testid="inspection-step-2"]', el => el.dataset.state), "current");
    await page.setViewport({ width: 390, height: 844 });
    assert.equal(await page.$eval('[data-testid="inspection-waiting"]', el => el.scrollWidth <= el.clientWidth), true);
    await page.setViewport({ width: 1360, height: 950 });
    assert.doesNotMatch(await text(page), /Add Service|Add Parts|Move to Estimation/);
    if (process.env.INSPECTION_SCREENSHOT_DIR) {
      const { mkdir } = await import("node:fs/promises");
      await mkdir(process.env.INSPECTION_SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({ path: `${process.env.INSPECTION_SCREENSHOT_DIR}/waiting.png`, fullPage: true });
    }
    await page.evaluate(() => window.__submitInspection());
    await page.waitForFunction(() => document.body.innerText.includes("Add Service") && document.body.innerText.includes("Add Parts"), { timeout: 8_000 });
    assert.doesNotMatch(await text(page), /Waiting for technician to/);
    assert.equal(await page.$eval('[data-testid="inspection-step-1"]', el => el.dataset.state), "complete");
    assert.equal(await page.$eval('[data-testid="inspection-step-2"]', el => el.dataset.state), "complete");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("admin can force inspection with a reason; failures stay locked and success survives reload", { timeout: 45_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const { page, errors } = await fixturePage(browser, { jobStatus: "on_hold", technician: "technician", bay: "Bay 1" });
    await page.goto(`http://localhost:80/jobs/${JOB}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    const force = await page.waitForSelector("xpath/.//button[normalize-space(.)='Force Inspection']");
    await force.click();
    const confirm = await page.waitForSelector("xpath/.//button[normalize-space(.)='Confirm Force Inspection']");
    assert.equal(await confirm.evaluate(button => button.disabled), true);
    await page.type("#inspection-override-reason", "Technician unavailable");
    await page.evaluate(() => { window.__overrideFailure = true; });
    await confirm.click();
    await page.waitForFunction(() => document.body.innerText.includes("Inspection has already changed"));
    assert.ok(await page.$("#inspection-override-reason"), "Failure preserves the confirmation dialog");
    await page.evaluate(() => { window.__overrideFailure = false; });
    await confirm.click();
    await page.waitForFunction(() => document.body.innerText.includes("Manual inspection enabled"));
    assert.deepEqual(await page.evaluate(() => window.__inspectionOverrideRequests.at(-1)), { confirmed: true, reason: "Technician unavailable" });
    await page.reload({ waitUntil: "networkidle0" });
    await page.waitForFunction(() => document.body.innerText.includes("Manual inspection enabled"));
    const inspection = await page.waitForSelector("xpath/.//*[@role='tab' and normalize-space(.)='Inspection']");
    await inspection.click();
    assert.match(await text(page), /Add Service/);
    assert.match(await text(page), /Add Parts/);
    assert.match(await text(page), /Move to Estimation/);
    if (process.env.INSPECTION_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.INSPECTION_SCREENSHOT_DIR}/manual.png`, fullPage: true });
    assert.deepEqual(errors, []);
    const staff = await fixturePage(browser, { jobStatus: "on_hold", technician: "technician", bay: "Bay 1", sessionRole: "service_advisor" });
    await staff.page.goto(`http://localhost:80/jobs/${JOB}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    await staff.page.waitForSelector('[data-testid="inspection-waiting"]');
    assert.doesNotMatch(await text(staff.page), /Force Inspection/);
  } finally { await browser.close(); }
});

test("Move to Estimation shows Send without reload or waiting for the slow detail refresh", { timeout: 45_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium",
    headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const { page, errors } = await fixturePage(browser, { jobStatus: "on_hold", technician: "technician", bay: "Bay 1", inspectionWorkflow: "manual" });
    await page.goto(`http://localhost:80/jobs/${JOB}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    const move = await page.waitForSelector("xpath/.//button[normalize-space(.)='Move to Estimation']");
    const start = Date.now();
    await move.click();
    await page.waitForFunction(() => Array.from(document.querySelectorAll("button")).some(button =>
      !button.disabled && /^Send\b/.test(button.textContent.trim())), { timeout: 8_000 });
    assert.ok(Date.now() - start < 8_000, "Send is available while the 50-second detail refresh is still pending");
    assert.equal(await page.evaluate(() => (window.__forceRequests ?? []).length), 1);
    assert.deepEqual(await page.evaluate(() => window.__forceRequests[0]), { status: "qc", expected_status: "on_hold" });
    assert.deepEqual(errors, []);
    await page.close();
  } finally { await browser.close(); }
});

test("Force Start Work asks an admin for a reason, preserves errors and starts the highlighted timer", { timeout: 120_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium",
    headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const state = { jobStatus: "qc", technician: "technician", bay: "Bay 1", sent: true,
      quotation: { ref: "QT-FIXTURE", status: "approved" } };
    const { page, errors } = await fixturePage(browser, state);
    const open = async () => {
      await (await page.waitForSelector("xpath/.//button[normalize-space(.)='Force Start Work']")).click();
      await page.waitForSelector('[role="dialog"] textarea');
      await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
    };
    const confirm = () => page.waitForSelector("xpath/.//*[@role='dialog']//button[normalize-space(.)='Force Start Work']");
    await page.goto(`http://localhost:80/jobs/${JOB}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    await open();
    assert.equal(await (await confirm()).evaluate(button => button.disabled), true);
    await page.type('[role="dialog"] textarea', "   ");
    assert.equal(await (await confirm()).evaluate(button => button.disabled), true);
    await page.type('[role="dialog"] textarea', "Cancel this reason");
    await (await page.waitForSelector("xpath/.//*[@role='dialog']//button[normalize-space(.)='Cancel']")).click();
    await page.waitForSelector('[role="dialog"]', { hidden: true });
    assert.equal(await page.evaluate(() => (window.__forceRequests ?? []).length), 0);
    await open();
    assert.equal(await page.$eval('[role="dialog"] textarea', field => field.value), "");
    const reason = "Technician began offline; admin is recording the start.";
    await page.type('[role="dialog"] textarea', reason);
    await page.evaluate(() => { window.__forceFailure = true; });
    await (await confirm()).click();
    await page.waitForFunction(() => document.body.innerText.includes("Fixture start was refused"));
    assert.equal(await page.$eval('[role="dialog"] textarea', field => field.value), reason);
    assert.equal(await page.$('[data-testid="running-work-timer"]'), null);
    await page.evaluate(() => { window.__forceFailure = false; });
    await (await confirm()).click();
    await page.waitForSelector('[data-testid="running-work-timer"]');
    await page.waitForSelector('[role="dialog"]', { hidden: true });
    const payloads = await page.evaluate(() => window.__forceRequests);
    assert.equal(payloads.length, 2);
    assert.deepEqual(payloads[1], { status: "in_progress", force_start: true, confirmed: true, expected_status: "qc", note: reason });
    await page.reload({ waitUntil: "networkidle0" });
    await page.waitForSelector('[data-testid="running-work-timer"]');
    assert.deepEqual(errors, []); await page.close();

    const advisor = await fixturePage(browser, { ...state, sessionRole: "service_advisor" });
    await advisor.page.goto(`http://localhost:80/jobs/${JOB}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    await advisor.page.waitForFunction(() => document.body.innerText.includes("Waiting for the technician to start."));
    assert.equal(await advisor.page.$("xpath/.//button[normalize-space(.)='Force Start Work']"), null);
    assert.deepEqual(advisor.errors, []); await advisor.page.close();
  } finally { await browser.close(); }
});

test("customer approval replaces inspection progress with Assign to Start without a reload", { timeout: 60_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium",
    headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const { page, errors } = await fixturePage(browser, {
      jobStatus: "qc", technician: "technician", bay: "Bay 1", quotation: { ref: "QT-FIXTURE", status: "sent" },
    });
    await page.goto(`http://localhost:80/jobs/${JOB}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    await page.waitForSelector('[aria-label="Inspection progress"]');
    await page.evaluate(() => window.__approveQuotation());
    const assign = await page.waitForSelector("xpath/.//button[normalize-space(.)='Assign to Start']", { timeout: 25000 });
    assert.equal(await page.$('[aria-label="Inspection progress"]'), null);
    assert.match(await text(page), /The customer has approved the estimation/);
    await assign.click();
    await page.waitForSelector("xpath/.//button[contains(., 'Awaiting Start')]");
    assert.match(await text(page), /Waiting for Technician to Start/);
    assert.equal(await page.$('[aria-label="Inspection progress"]'), null);
    assert.equal(await page.$('[data-testid="running-work-timer"]'), null);
    assert.deepEqual(errors, []);
    await page.close();
  } finally { await browser.close(); }
});

test("approved quotation hands work to the technician; only technician start opens the highlighted live timer", { timeout: 120_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium",
    headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const { page, errors } = await fixturePage(browser, {
      jobStatus: "qc", technician: "technician", bay: "Bay 1", quotation: { ref: "QT-FIXTURE", status: "approved" },
    });
    await page.goto("http://localhost:80/quotations/44444444-4444-4444-8444-444444444444?tenant=demo-workshop", { waitUntil: "networkidle0" });
    const send = await page.waitForSelector("xpath/.//button[contains(., 'Assign to Start')]");
    assert.equal(await page.$("xpath/.//button[contains(., 'Send Estimation for Approval')]"), null);
    await send.click();
    await page.waitForSelector("xpath/.//button[contains(., 'Awaiting Start')]");
    await page.reload({ waitUntil: "networkidle0" });
    await page.waitForSelector("xpath/.//button[contains(., 'Awaiting Start')]");
    await page.goto(`http://localhost:80/jobs/${JOB}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    await page.waitForSelector("xpath/.//button[contains(., 'Awaiting Start')]");
    assert.equal(await page.$('[data-testid="running-work-timer"]'), null, "Sending does not start time");
    await page.evaluate(() => window.__startTechnicianWork());
    await page.waitForSelector('[data-testid="running-work-timer"]', { timeout: 25000 });
    const timer = await page.$eval('[data-testid="running-work-timer"] .font-mono', el => el.textContent);
    await page.waitForFunction(previous => document.querySelector('[data-testid="running-work-timer"] .font-mono')?.textContent !== previous, {}, timer);
    assert.match(await text(page), /Technician working · Live timer/);
    await page.reload({ waitUntil: "networkidle0" });
    await page.waitForSelector('[data-testid="running-work-timer"]');
    assert.deepEqual(errors, []);
    await page.close();
  } finally { await browser.close(); }
});

test("Job Card flow: confirmed booking opens its Job Card for intake, technician gate and report sharing gate", { timeout: 120_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium",
    headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    // Confirmed bookings open their New Job Card; vehicle intake is a separate action on that card.
    let { page, errors } = await fixturePage(browser, {});
    await page.goto(`http://localhost:80/bookings/${BOOKING}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    const change = await page.waitForSelector("xpath/.//button[contains(., 'Change Status')]");
    await change.click();
    const item = await page.waitForSelector("xpath/.//*[@role='menuitem'][contains(., 'Open Job Card')]");
    await item.click();
    await page.waitForFunction(() => location.pathname.startsWith("/jobs/"));
    await (await page.waitForSelector("xpath/.//button[contains(.,'Start Check-in')]")).click();
    await page.waitForFunction(() => document.querySelector('[role="dialog"]')?.innerText.includes("Vehicle Check-In"), { timeout: 15_000 });
    assert.equal((await text(page)).includes("View job"), false);
    assert.deepEqual(errors, []); await page.close();

    // No technician → Send to Technician is disabled with the required message.
    ({ page, errors } = await fixturePage(browser, { jobStatus: "waiting", bay: "Bay 1" }));
    await page.goto(`http://localhost:80/jobs/${JOB}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    await page.waitForFunction(() => document.body.innerText.includes("Assign a technician and bay first."));
    const disabled = await page.$eval("xpath/.//button[contains(., 'Send to Technician')]", el => el.disabled);
    assert.equal(disabled, true);
    assert.equal((await text(page)).includes("Start Inspection"), false, "Admin button renamed");
    assert.deepEqual(errors, []); await page.close();

    // Technician and bay set → Send to Technician is enabled.
    ({ page, errors } = await fixturePage(browser, { jobStatus: "waiting", bay: "Bay 1", technician: "44444444-4444-4444-8444-444444444444" }));
    await page.goto(`http://localhost:80/jobs/${JOB}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    await page.waitForSelector("xpath/.//button[contains(., 'Send to Technician')]");
    assert.equal(await page.$eval("xpath/.//button[contains(., 'Send to Technician')]", el => el.disabled), false);
    assert.equal((await text(page)).includes("Assign a technician and bay first."), false);
    assert.deepEqual(errors, []); await page.close();

    // Unapproved report → sharing hidden with the required message.
    ({ page, errors } = await fixturePage(browser, { jobStatus: "completed", bay: "Bay 1", technician: "t" }));
    await page.goto(`http://localhost:80/jobs/${JOB}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    await page.evaluate(() => {
      const tab = [...document.querySelectorAll('[role="tab"]')].find(t => t.textContent === "Job Report");
      if (!tab) throw Error("Missing Job Report tab");
      tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    });
    await page.waitForSelector('[data-testid="status-share-blocked"]');
    assert.equal(await page.$eval('[data-testid="status-share-blocked"]', el => el.textContent), "Report must be approved before sharing.");
    assert.equal(await page.$('[data-testid="button-share-email"]'), null);
    assert.ok(await page.$('[data-testid="button-approve-report-first"]'), "Unapproved reports retain the existing invoice approval gate");
    assert.deepEqual(errors, []); await page.close();
  } finally { await browser.close(); }
});
