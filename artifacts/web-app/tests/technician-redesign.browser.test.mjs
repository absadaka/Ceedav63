import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
const require = createRequire(import.meta.url);
const lighthouseRequire = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(lighthouseRequire.resolve("puppeteer-core"));
const ID = "11111111-1111-4111-8111-111111111111";
const EXID = "77777777-7777-4777-8777-777777777777";
const screenshotDir = process.env.TECHNICIAN_SCREENSHOT_DIR;

async function technicianPage(browser, mobile = false) {
  const page = await browser.newPage(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewport(mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
  await page.evaluateOnNewDocument(({ ID, EXID }) => {
    localStorage.setItem("ceeda_session", JSON.stringify({ sessionToken: "fictional-ui-only", userId: "fixture-tech", tenantId: "fixture",
      tenantSlug: "demo-workshop", name: "John Tester", email: "technician@example.invalid", role: "technician" }));
    window.__phase = sessionStorage.getItem("tech-phase") ?? "not_started";
    window.__writes = [];
    const base = { id: ID, ref: "JC-2026-0042", type: "service_job", status: "on_hold", technician_stage: "on_hold",
      client_name: "Sample Customer", make: "BMW", model: "X6", year: "2023", color: "Black", plate_number: "DEMO",
      customer_concern: "Brake inspection", bay: "1", technician_id: "fixture-tech", created_at: new Date().toISOString() };
    const active = [
      base,
      { ...base, id: "88888888-8888-4888-8888-888888888888", ref: "JC-2026-0043", status: "qc", technician_stage: "approved", work_dispatched: true },
      { ...base, id: "22222222-2222-4222-8222-222222222222", ref: "JC-2026-0041", status: "in_progress", technician_stage: "in_progress", client_name: "Example Customer", make: "Toyota", model: "Camry", bay: "2" },
    ];
    const history = [
      { ...base, id: "33333333-3333-4333-8333-333333333333", ref: "JC-2026-0038", status: "completed", technician_stage: "completed", technician_note: "Brake pads replaced.", completed_at: new Date().toISOString() },
      { ...base, id: "44444444-4444-4444-8444-444444444444", ref: "JC-2026-0036", status: "paid", technician_stage: "completed", completed_at: new Date().toISOString() },
      { ...base, id: "55555555-5555-4555-8555-555555555555", ref: "JC-2026-0020", status: "delivered", technician_stage: "completed", completed_at: "2025-01-03T10:00:00.000Z" },
    ];
    const express = { ...base, id: EXID, type: "express_job", ref: "EX-2026-0012", status: "waiting" };
    window.__setTechPhase = phase => { window.__phase = phase; sessionStorage.setItem("tech-phase", phase); };
    window.fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.url, location.origin);
      let result = { data: [], rows: [], items: [], unread: 0, total: 0 };
      const json = value => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
      if (url.pathname === "/api/technician-alerts/read") {
        const { id } = JSON.parse(init.body);
        sessionStorage.setItem(`alert-read:${id}`, "true");
        return json({ ok: true });
      }
      if (url.pathname === "/api/technician-alerts") {
        const alerts = [
          { id: "assigned:fixture", jobId: ID, jobRef: base.ref, jobType: "service_job", kind: "assigned", createdAt: "2026-12-06T10:00:00Z" },
          { id: "approved:fixture", jobId: active[1].id, jobRef: active[1].ref, jobType: "service_job", kind: "approved", createdAt: "2026-12-06T11:00:00Z" },
          ...(window.__newAssignment ? [{ id: "assigned:new", jobId: EXID, jobRef: express.ref, jobType: "express_job", kind: "assigned", createdAt: "2026-12-06T12:00:00Z" }] : []),
        ].map(alert => ({ ...alert, read: sessionStorage.getItem(`alert-read:${alert.id}`) === "true" }));
        return json({ alerts, unread: alerts.filter(a => !a.read).length });
      }
      if (init?.method === "PUT" && url.pathname.endsWith("/inspection-summary")) {
        const body = JSON.parse(init.body);
        window.__writes.push({ path: url.pathname, method: "PUT", body });
        sessionStorage.setItem("tech-saved-summary", body.summary);
        return json({ summary: body.summary });
      }
      if (init?.method === "POST") {
        const body = JSON.parse(init.body);
        window.__writes.push({ path: url.pathname, body });
        if (url.pathname.endsWith("/inspection/start")) window.__setTechPhase("running");
        if (url.pathname.endsWith("/inspection/submit")) window.__setTechPhase("submitted");
        if (url.pathname.endsWith("/status")) window.__setTechPhase(body.status === "in_progress" ? "work" : "running");
        if (url.pathname.includes(EXID) && url.pathname.endsWith("/status")) sessionStorage.setItem("express-status", body.status);
        return json({ job: base, summary: "Inspection indicates worn brake pads; replacement is recommended." });
      }
      if (url.pathname.startsWith("/api/job-reports/")) {
        const context = { job_id: ID, job_ref: base.ref, job_type: "service_job", job_status: "in_progress", vehicle: "BMW X6",
          vin: "", plate: "DEMO", customer_name: "Sample Customer", technician_name: "John Tester", workshop_name: "Fixture" };
        const body = { tasks: [], parts: [], inspections: [], findings: [], photos: [], comments: "" };
        result = { context, defaults: body, catalog: [], history: [], can_edit: true, can_review: false, can_share: false,
          report: { id: "66666666-6666-4666-8666-666666666666", revision: 1, version: 1, status: "draft", context, body } };
      } else if (url.pathname === "/api/jobs") {
        const rows = url.searchParams.get("view") === "history" ? history : url.searchParams.get("type") === "express_job"
          ? [express] : active;
        const search = (url.searchParams.get("search") ?? "").toLowerCase();
        const data = rows.filter(row => JSON.stringify(row).toLowerCase().includes(search));
        result = { data, total: data.length, page: 1, limit: 50 };
      } else if (url.pathname.startsWith("/api/jobs/")) {
        const record = [...active, ...history, express].find(row => url.pathname.includes(row.id)) ?? base;
        const isExpress = record.type === "express_job";
        const historical = history.some(row => row.id === record.id) || isExpress && sessionStorage.getItem("express-status") === "completed";
        const phase = window.__phase, running = phase === "running", working = phase === "work";
        const status = isExpress ? sessionStorage.getItem("express-status") ?? record.status : historical ? record.status : working ? "in_progress" : ["submitted", "approved"].includes(phase) ? "qc" : record.status;
        result = { job: { ...record, status, technician_stage: historical ? "completed" : working ? "in_progress" : "on_hold" },
          read_only: historical, inspection_locked: phase === "approved" || working, inspection_status: historical ? null : running ? "running" : ["submitted", "approved"].includes(phase) ? "submitted" : "not_started",
          can_start: phase === "approved", work_dispatched: phase === "approved", inspection_manual: false, check_in_complete: true,
          parts: [{ id: "part1", description: "Brake pads", qty: "2", part_number: "BP-1" }],
          techNotes: [{ id: "note1", note: "Inspect front brakes", created_at: "2026-12-01T10:00:00Z" }],
          reportNotes: historical ? [{ id: "report1", note: "Replaced brake pads and tested braking.", created_at: "2026-12-01T10:00:00Z", created_by_name: "John Tester" }] : [],
          timeLogs: running || working ? [{ id: "timer1", started_at: new Date(Date.now() - 450_000).toISOString(), ended_at: null, notes: running ? "Inspection — technician started" : "Work started — automatic time log" }] : [],
          inspectionSummary: sessionStorage.getItem("tech-saved-summary") ?? (phase === "submitted" ? "Brake inspection findings" : null),
        };
      } else if (url.pathname === "/api/settings/catalog") result = { items: [{ id: "catalog1", type: "part", name: "Brake pads" }] };
      else if (url.pathname === "/api/billing/access") result = { access: "full", isExpiredTrial: false };
      return json(result);
    };
  }, { ID, EXID });
  return { page, errors };
}
async function clickText(page, tag, text) {
  await page.waitForFunction((tag, text) => [...document.querySelectorAll(tag)].some(el => (el.getAttribute("aria-label") || el.textContent).toLowerCase().includes(text.toLowerCase())), {}, tag, text);
  const handle = await page.evaluateHandle((tag, text) => [...document.querySelectorAll(tag)].find(el => (el.getAttribute("aria-label") || el.textContent).toLowerCase().includes(text.toLowerCase())), tag, text);
  await handle.asElement().click();
  await handle.dispose();
}
async function saveScreenshot(page, name) {
  if (!screenshotDir) return;
  await mkdir(screenshotDir, { recursive: true });
  await page.screenshot({ path: `${screenshotDir}/${name}.png`, fullPage: true });
}
async function clickVisible(page, selector) {
  await page.$eval(selector, el => el.scrollIntoView({ block: "center" }));
  await page.locator(selector).click();
}
test("technician board and completed table match the reference without exposing manager features", { timeout: 60_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const { page, errors } = await technicianPage(browser);
    await page.goto("http://localhost:80/jobs?tenant=demo-workshop", { waitUntil: "networkidle0" });
    await page.waitForFunction(() => document.body.innerText.includes("JC-2026-0042"));
    assert.equal(await page.evaluate(() => [...document.querySelectorAll("aside a")].some(el => /Invoices|Quotations|Customers|Bookings/.test(el.textContent))), false);
    assert.equal(await page.evaluate(() => [...document.querySelectorAll("aside a")].some(el => el.textContent.includes("Express"))), true);
    assert.equal(await page.evaluate(() => /AED|Unit price|technician@example.invalid/.test(document.querySelector("main").innerText)), false);
    assert.equal(await page.$eval('[data-testid="tab-assigned"]', el => getComputedStyle(el).backgroundColor), "rgb(22, 26, 255)");
    assert.equal(await page.$$eval(".tp-board > section", els => els.length), 4);
    assert.equal(await page.$eval('[data-testid="column-approved"]', el => el.textContent.includes("JC-2026-0043")), true);
    assert.equal(await page.$eval('[data-testid="column-on_hold"]', el => el.textContent.includes("JC-2026-0043")), false);
    assert.equal(await page.$('[data-testid="column-ready"]'), null);
    assert.equal(await page.evaluate(() => /Ready for Delivery|Delivered/.test(document.querySelector("main").innerText)), false);
    assert.equal(await page.$eval("aside", el => getComputedStyle(el).backgroundColor), "rgb(26, 26, 26)");
    await page.click('button[aria-label="Switch to light sidebar"]');
    assert.equal(await page.$eval("aside", el => getComputedStyle(el).backgroundColor), "rgb(245, 245, 245)");
    await page.click('button[aria-label="Switch to dark sidebar"]');
    await saveScreenshot(page, "assigned-board-desktop");
    await page.focus('[data-testid="tab-assigned"]');
    await page.keyboard.press("ArrowRight");
    await page.waitForSelector("main table");
    await page.waitForFunction(() => document.querySelector("main table").innerText.includes("JC-2026-0020"));
    assert.ok(await page.evaluate(() => document.querySelector("main table").innerText.includes("JC-2026-0038")));
    await saveScreenshot(page, "completed-history-desktop");
    await page.goto("http://localhost:80/express-jobs?tenant=demo-workshop", { waitUntil: "networkidle0" });
    await page.waitForFunction(() => document.body.innerText.includes("EX-2026-0012"));
    assert.ok(await page.evaluate(() => [...document.querySelectorAll("a")].some(el => el.href.includes("/express-jobs/history"))));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
test("technician notifications show assignments, save read status and announce new work", { timeout: 60_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const { page, errors } = await technicianPage(browser);
    await page.goto("http://localhost:80/jobs?tenant=demo-workshop", { waitUntil: "networkidle0" });
    await page.waitForSelector('[aria-label="2 unread job notifications"]');
    await page.click('[data-testid="technician-notifications"]');
    await page.waitForFunction(() => document.body.innerText.includes("Approved job assigned"));
    assert.match(await page.$eval('[role="menu"]', el => el.innerText), /New job assigned/);
    await page.evaluate(() => window.__setTechPhase("approved"));
    await clickText(page, '[role="menuitem"]', "Approved job assigned");
    await page.waitForFunction(() => location.pathname.includes("88888888-8888-4888-8888-888888888888"));
    await page.waitForSelector('[aria-label="1 unread job notifications"]');
    await page.reload({ waitUntil: "networkidle0" });
    await page.waitForSelector('[aria-label="1 unread job notifications"]');
    await page.click('[data-testid="technician-notifications"]');
    await page.waitForSelector('[role="menuitem"][data-unread="false"]');
    await page.keyboard.press("Escape");
    await page.evaluate(() => { window.__newAssignment = true; });
    await page.waitForSelector('[aria-label="2 unread job notifications"]', { timeout: 20000 });
    await page.waitForFunction(() => [...document.querySelectorAll("[data-sonner-toast]")].some(el => el.textContent.includes("New job assigned")));
    await saveScreenshot(page, "assignment-notification");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("technician stacked boxes keep inspection AI, saved findings, approval and work-timer rules", { timeout: 60_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const { page, errors } = await technicianPage(browser);
    await page.goto(`http://localhost:80/jobs/${ID}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    await page.waitForFunction(() => document.body.innerText.includes("JC-2026-0042"));
    assert.equal(await page.$('main [role="tab"]'), null);
    assert.deepEqual(await page.$$eval('main [data-testid^="panel-"]', els => els.map(el => el.dataset.testid)), ["panel-timers", "panel-services-parts", "panel-findings", "panel-time-logs"]);
    assert.equal(await page.$eval('[data-testid="button-start-inspection"]', el => getComputedStyle(el).backgroundColor), "rgb(22, 26, 255)");
    assert.equal(await page.$('input[aria-label="Service or part description"]'), null, "Inspection editing remains gated before Start Inspection");
    await saveScreenshot(page, "job-detail-desktop");
    await clickText(page, "button", "Start Inspection");
    await page.waitForFunction(() => document.body.innerText.includes("Stop & submit findings"));
    await clickVisible(page, '[data-testid="panel-findings"] [data-testid="button-inspection-ai"]');
    try {
      await page.waitForFunction(() => document.querySelector('[data-testid="input-inline-findings"]').value.includes("worn brake pads"), { timeout: 8_000 });
    } catch {
      await saveScreenshot(page, "inline-ai-debug");
      throw new Error(`Inline AI did not populate: ${JSON.stringify(await page.evaluate(() => {
        const el=document.querySelector('[data-testid="panel-findings"] button'),r=el.getBoundingClientRect();
        return {writes:window.__writes,disabled:el.disabled,rect:r.toJSON(),hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.outerHTML.slice(0,500)};
      }))}`);
    }
    assert.equal(await page.evaluate(() => window.__writes.some(w => w.method === "PUT")), false, "AI never saves automatically");
    await page.type('[data-testid="input-inline-findings"]', " Technician reviewed.");
    await page.type('[data-testid="input-part-description"]', "Air filter");
    await clickVisible(page, '[data-testid="button-add-part"]');
    await page.waitForFunction(() => window.__writes.some(w => w.path.endsWith("/parts")));
    await page.waitForFunction(() => document.querySelector('[data-testid="input-part-description"]').value === "");
    assert.ok(await page.$eval('[data-testid="input-inline-findings"]', el => el.value.endsWith("Technician reviewed.")));
    await clickVisible(page, '[data-testid="button-save-inspection-note"]');
    await page.waitForFunction(() => window.__writes.some(w => w.method === "PUT"));
    await page.reload({ waitUntil: "networkidle0" });
    await page.waitForSelector('[data-testid="input-inline-findings"]');
    assert.ok(await page.$eval('[data-testid="input-inline-findings"]', el => el.value.endsWith("Technician reviewed.")));
    await saveScreenshot(page, "job-detail-stacked");
    await clickText(page, "button", "Stop & submit findings");
    await page.waitForSelector('[role="dialog"] textarea[aria-label="Inspection findings"]');
    assert.ok(await page.$eval('[role="dialog"] textarea', el => el.value.endsWith("Technician reviewed.")));
    assert.ok(await page.$('[role="dialog"] [data-testid="button-inspection-ai"]'));
    assert.ok(await page.$('[role="dialog"] [data-testid="input-estimated-hours"]'));
    await page.keyboard.press("Escape");
    await page.evaluate(() => window.__setTechPhase("approved"));
    await page.reload({ waitUntil: "networkidle0" });
    await page.waitForFunction(() => [...document.querySelectorAll("button")].some(el => el.textContent === "Start the Work" && !el.disabled));
    assert.equal(await page.$('input[aria-label="Service or part description"]'), null, "Approved inspection stays locked");
    await clickText(page, "button", "Start the Work");
    await page.waitForSelector('[data-testid="running-work-timer"]');
    assert.ok(await page.evaluate(() => document.body.innerText.includes("Return to Inspection")));
    assert.equal(await page.evaluate(() => window.__writes.filter(write => write.path.endsWith("/status")).length), 1);
    await clickText(page, "button", "Return to Inspection");
    await page.waitForSelector('[role="dialog"] [data-testid="input-return-reason"]');
    assert.equal(await page.$eval('[data-testid="button-confirm-return"]', el => el.disabled), true);
    await page.keyboard.press("Escape");
    await page.waitForSelector('[role="dialog"]', { hidden: true });
    await clickText(page, "button", "Job completed");
    try {
      await page.waitForSelector('[role="dialog"] [data-testid="button-generate-report"]', { timeout: 8_000 });
    } catch {
      throw new Error(`Completion report did not load: ${JSON.stringify(errors)} ${await page.evaluate(() => document.body.innerText)}`);
    }
    assert.ok(await page.evaluate(() => document.querySelector('[role="dialog"]').innerText.includes("Work Summary")));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
test("Express uses the same stacked boxes and keeps its own completion and note actions", { timeout: 45_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const { page, errors } = await technicianPage(browser);
    await page.goto(`http://localhost:80/express-jobs/${EXID}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    await page.waitForSelector('[data-testid="button-complete-express"]');
    assert.equal(await page.$('main [role="tab"]'), null);
    assert.deepEqual(await page.$$eval('main [data-testid^="panel-"]', els => els.map(el => el.dataset.testid)), ["panel-timers", "panel-services-parts", "panel-findings", "panel-time-logs"]);
    assert.equal(await page.$('[data-testid="button-start-inspection"]'), null);
    assert.equal(await page.$('[data-testid="button-inspection-ai"]'), null, "Express retains its no-inspection workflow");
    assert.equal(await page.$eval("aside", el => getComputedStyle(el).backgroundColor), "rgb(26, 26, 26)");
    await page.type('[data-testid="input-work-note"]', "Replaced filter and checked fit.");
    await page.click('[data-testid="button-save-note"]');
    await page.waitForFunction(() => window.__writes.some(w => w.path.endsWith("/notes")));
    await page.click('[data-testid="button-complete-express"]');
    await page.waitForFunction(() => window.__writes.some(w => w.path.endsWith("/status") && w.body.status === "completed"));
    await page.waitForFunction(() => document.querySelector('[data-testid="status-stage"]').textContent === "Work Done");
    assert.equal(await page.$('[data-testid="input-work-note"]'), null);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
test("technician board and detail remain usable without whole-page overflow on a phone", { timeout: 60_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const { page, errors } = await technicianPage(browser, true);
    await page.goto("http://localhost:80/jobs?tenant=demo-workshop", { waitUntil: "networkidle0" });
    await page.waitForFunction(() => document.body.innerText.includes("JC-2026-0042"));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await saveScreenshot(page, "assigned-board-mobile");
    await clickText(page, "button", "Open menu");
    await page.waitForFunction(() => [...document.querySelectorAll("aside a")].some(el => el.textContent.includes("Express")));
    await page.keyboard.press("Escape");
    await page.goto(`http://localhost:80/jobs/${ID}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    await page.waitForFunction(() => document.body.innerText.includes("JC-2026-0042"));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await saveScreenshot(page, "job-detail-mobile");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
