import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
const require = createRequire(import.meta.url);
const lighthouseRequire = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(lighthouseRequire.resolve("puppeteer-core"));
const JOB = "11111111-1111-4111-8111-111111111111";
const launch = () => puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const button = (page, text) => page.evaluate(text => {
  const candidate = [...document.querySelectorAll("button")].find(el => el.textContent.trim() === text && el.getClientRects().length);
  if (!candidate) throw Error(`Missing visible button: ${text}`); candidate.click();
}, text);
const back = page => page.evaluate(() => [...document.querySelectorAll('button[aria-label="Go back to previous step"]')]
  .find(el => el.getClientRects().length).click());
const next = async (page, step) => { await page.click(`button[form="step${step}-form"]`); await page.waitForSelector(`#step${step + 1}-form`); };
const setInput = (page, selector, value) => page.$eval(selector, (el, value) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}, value);

test("signup supplies detailing services and materials, preserves edits on backtracking, converts currency and submits only enabled rows", { timeout: 75_000 }, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage(), errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.setViewport({ width: 1280, height: 950 });
    await page.evaluateOnNewDocument(() => {
      localStorage.clear();
      window.__signup = null;
      window.fetch = async (input, init = {}) => {
        const path = new URL(typeof input === "string" ? input : input.url, location.origin).pathname;
        let result = {}, status = 200;
        if (path === "/api/auth/check-email") result = { available: true, exists: false };
        if (path === "/api/onboarding") {
          window.__signup = JSON.parse(init.body);
          result = { success: true, slug: "starter-fixture", redirectTo: "/dashboard?tenant=starter-fixture" };
          status = 201;
        }
        if (path === "/api/auth/login") result = { sessionToken: "fixture-only", user: {
          id: "fixture-owner", name: "Starter owner", email: "starter@example.invalid", role: "owner", tenantId: "fixture",
        }, tenant: { slug: "starter-fixture", name: "Starter workshop" } };
        return new Response(JSON.stringify(result), { status, headers: { "Content-Type": "application/json" } });
      };
    });
    await page.goto("http://localhost:80/register", { waitUntil: "networkidle0" });
    await page.type("#signup-name", "Starter owner");
    await page.type("#signup-email", "starter@example.invalid");
    await page.type("#signup-password", "FixtureOnly!2026");
    await next(page, 1);
    await button(page, "Car Care & Detailing");
    await next(page, 2);
    await page.type("#signup-business", "Starter workshop");
    await next(page, 3);
    await page.click('[data-testid="option-team-size-independent"]');
    await next(page, 4);
    await page.select("#loc-currency", "USD");
    await next(page, 5);
    const names = () => page.$$eval('input[aria-label="Service name"]', els => els.map(el => el.value));
    assert.equal((await names()).length, 30);
    assert.equal((await names())[0], "Exterior hand wash");
    assert.equal((await names()).some(name => /oil change|brake/i.test(name)), false);
    assert.equal(await page.$$eval('[aria-label="Unit price (USD)"]', els => els[0].value), "15.00");
    assert.equal(await page.$$eval('[aria-label="Duration (minutes)"]', els => els.length), 15);
    await setInput(page, 'input[aria-label="Service name"]', "Owner's hand wash");
    await setInput(page, '[aria-label="Unit price (USD)"]', "99.99");
    await page.click('button[aria-label="Remove Interior vacuum and wipe-down"]');
    await page.$eval('button[aria-label="Enable Foam polishing pad (each)"]', el => el.click());
    // Return to the category step without changing selections. Names/prices/deletions/toggles survive.
    for (let step = 6; step > 2; step--) { await back(page); await page.waitForSelector(`#step${step - 1}-form`); }
    await next(page, 2); await next(page, 3); await next(page, 4);
    await page.select("#loc-currency", "GBP"); await next(page, 5);
    assert.equal((await names()).length, 29);
    assert.equal((await names())[0], "Owner's hand wash");
    assert.equal(await page.$eval('[aria-label="Unit price (GBP)"]', el => el.value), "78.99");
    assert.equal(await page.$eval('button[aria-label="Enable Foam polishing pad (each)"]', el => el.getAttribute("aria-checked")), "false");
    await mkdir("generated-artifacts/starter-catalog", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/starter-catalog/signup-detailing.png" });
    await page.setViewport({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await page.screenshot({ path: "generated-artifacts/starter-catalog/signup-mobile.png" });
    await next(page, 6);
    await page.click("#accept-terms"); await page.click('button[form="step7-form"]');
    await page.waitForFunction(() => window.__signup !== null);
    const payload = await page.evaluate(() => window.__signup);
    assert.equal(payload.locale.currency, "GBP");
    assert.deepEqual(payload.shop.categories, ["car_care_detailing"]);
    assert.equal(payload.services.length, 28);
    assert.equal(payload.services[0].name, "Owner's hand wash");
    assert.equal(payload.services[0].unit_price, "78.99");
    assert.equal(payload.services.filter(item => item.type === "part").length, 14);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("check-in offers detailing-specific common services without adding billable lines, and safely handles category failures", { timeout: 60_000 }, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage(), errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    await page.setViewport({ width: 1360, height: 950 });
    await page.evaluateOnNewDocument(JOB => {
      localStorage.setItem("ceeda_session", JSON.stringify({ sessionToken: "fictional", tenantId: "fixture",
        tenantSlug: "demo-workshop", role: "owner", name: "Starter tester", email: "starter@example.invalid" }));
      const job = { id: JOB, ref: "JC-STARTER", type: "service_job", status: "new", priority: "normal",
        client_name: "Fictional Customer", vin: "VIN", mileage_in: "100", vehicle_mileage: "100",
        seq: 1, created_at: "2026-12-06T00:00:00Z", updated_at: "2026-12-06T00:00:00Z" };
      // Match the complete detail contract enforced by the Job Card page.
      for (const field of ["bay", "started_at", "completed_at", "qc_at", "mileage_out", "scheduled_date",
        "customer_concern", "technician_note", "qc_note", "internal_note", "cancellation_note",
        "client_id", "client_phone", "client_email", "vehicle_id", "plate_number", "make", "model",
        "year", "color", "fuel_type", "advisor_id", "advisor_name", "advisor_phone", "technician_id",
        "technician_name", "qc_by", "qc_by_name", "quotation_id", "booking_id", "source_inspection_id"]) job[field] = null;
      window.__writes = [];
      window.__categoryFailure = sessionStorage.getItem("category-failure") === "true";
      window.fetch = async (input, init = {}) => {
        const path = new URL(typeof input === "string" ? input : input.url, location.origin).pathname;
        const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
        if (path.startsWith("/api/") && init.method && init.method !== "GET") window.__writes.push({ path, body: init.body });
        let result = { data: [], items: [], rows: [], total: 0, unread: 0 };
        if (path === "/api/workshop/categories") {
          if (window.__categoryFailure) return json({ error: "Fixture category outage" }, 503);
          result = { tenant_id: "fixture", categories: [{ key: "car_care_detailing", label: "Car Care & Detailing" }] };
        } else if (path.startsWith("/api/job-reports/")) {
          result = { context: { job_id: JOB, job_ref: job.ref, job_type: "service_job", job_status: "new",
            vehicle: "", vin: "", plate: "", customer_name: "Fictional Customer", technician_name: "",
            workshop_name: "Fixture" }, defaults: { tasks: [], parts: [], inspections: [], findings: [], photos: [], comments: "" },
            history: [], catalog: [], can_edit: false, can_review: false, can_share: false };
        } else if (path === `/api/jobs/${JOB}/check-in`) {
          if (init.method === "POST") { window.__checkIn = JSON.parse(init.body); return json({ success: true }); }
          result = { record: null, terms: { version: "v1", text: "Fixture terms" }, advisors: [] };
        } else if (path === `/api/jobs/${JOB}`) result = { job, parts: [], photos: [], statusHistory: [],
          assignments: [], timeLogs: [], totalMinutes: 0, quotation: null, invoices: [], techNotes: [], reportNotes: [], checkIn: null,
          quotationOutOfSync: false, quotationChanges: [], quoteLineItems: [], quoteAdvancePayments: [],
          quoteTotalPaid: 0, quoteBalance: 0, inspectionParts: [], inspectionTechNote: null, inspectionRef: null,
          inspectionWorkflow: null, workDispatch: null, handover: null, deliveryFeedback: null,
          comebackLinks: [], workSummary: null, inspectionSummary: null };
        return json(result);
      };
    }, JOB);
    await page.goto(`http://localhost:80/jobs/${JOB}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    const start = await page.waitForSelector("xpath/.//button[contains(.,'Start Check-in')]", { timeout: 10_000 }).catch(async error => {
      throw new Error(`${error.message}\nPage: ${await page.evaluate(() => document.body.innerText)}\nBrowser errors: ${errors.join("; ")}`);
    });
    await start.click();
    await page.waitForSelector('[data-testid="checkin-common-services"] .checkin-chip');
    const suggestions = await page.$$eval('[data-testid="checkin-common-services"] .checkin-chip', els => els.map(el => el.textContent.trim()));
    assert.equal(suggestions.length, 16);
    assert.ok(suggestions.includes("Exterior hand wash"));
    assert.ok(!suggestions.includes("Oil Change"));
    await button(page, "Exterior hand wash");
    assert.equal(await page.$eval('[data-testid="checkin-common-services"] .checkin-chip', el => el.getAttribute("aria-pressed")), "true");
    assert.deepEqual(await page.evaluate(() => window.__writes), [], "Suggestions never create quotation or catalogue items");
    await page.screenshot({ path: "generated-artifacts/starter-catalog/check-in-detailing.png" });
    await page.type('[aria-label="Service requirements"]', "Customer requests exterior hand wash");
    await page.click('[aria-label="Valuables confirmation"]');
    await page.click('[aria-label="Accept terms and conditions"]');
    await button(page, "Type Name");
    await page.type('[aria-label="Typed customer signature"]', "Fictional Customer");
    await button(page, "Complete Check-In");
    await page.waitForFunction(() => window.__checkIn !== undefined);
    assert.deepEqual(await page.evaluate(() => window.__checkIn.services), ["Exterior hand wash"]);
    // Fresh page, categories unavailable: form remains usable, never silently substitutes mechanical suggestions.
    await page.evaluate(() => { sessionStorage.setItem("category-failure", "true"); });
    await page.reload({ waitUntil: "networkidle0" });
    await (await page.waitForSelector("xpath/.//button[contains(.,'Start Check-in')]")).click();
    await page.waitForFunction(() => document.body.innerText.includes("Could not load workshop suggestions"), { timeout: 15_000 });
    assert.equal(await page.$$eval('[data-testid="checkin-common-services"] .checkin-chip', els => els.map(el => el.textContent.trim()).includes("Oil Change")), false);
    assert.ok(await page.$('[aria-label="Service requirements"]'));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
