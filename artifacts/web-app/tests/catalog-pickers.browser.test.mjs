import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const tools = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(tools.resolve("puppeteer-core"));
const jobId = "11111111-1111-4111-8111-111111111111";

async function fixture(browser, { mobile = false, type = "service_job", status = "qc", role = "owner", manual = false } = {}) {
  const page = await browser.newPage();
  await page.setViewport({ width: mobile ? 390 : 1360, height: 900, isMobile: mobile, hasTouch: mobile });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.evaluateOnNewDocument(({ type, status, role, manual, jobId }) => {
    localStorage.setItem("ceeda_session", JSON.stringify({
      sessionToken: "fictional", tenantId: "fixture", tenantSlug: "demo-workshop",
      role, name: "Catalog tester", email: "catalog@example.invalid",
    }));
    window.__partWrites = [];
    const job = { id: jobId, ref: "CATALOG-FIXTURE", type, status, priority: "normal", client_name: "Fictional Customer" };
    const items = [
      { id: "service", name: "Annual service", type: "labour", sku: "LAB-1", unit_price: "99", is_active: true },
      { id: "part", name: "Air filter", type: "part", sku: "FLT-1", unit_price: "25", is_active: true },
      { id: "oil", name: "Engine oil", type: "consumable", sku: "OIL-1", unit_price: "40", is_active: true },
      { id: "retired", name: "Retired filter", type: "part", unit_price: "1", is_active: false },
      ...Array.from({ length: 25 }, (_, n) => ({
        id: `extra-${n}`, name: `Spare filter ${n}`, type: "part", sku: `SP-${n}`, unit_price: "15", is_active: true,
      })),
    ];
    window.fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.url, location.origin);
      let result = { data: [], rows: [], items: [], total: 0, unread: 0 };
      if (url.pathname === `/api/jobs/${jobId}`) result = {
        job, parts: [], photos: [], statusHistory: [], assignments: [], timeLogs: [], totalMinutes: 0,
        quotation: null, invoices: [], techNotes: [], reportNotes: [], checkIn: type === "express_job" ? {} : null,
        inspectionWorkflow: manual ? "manual" : "waiting",
      };
      else if (url.pathname.startsWith("/api/job-reports/")) result = {
        context: { job_id: jobId, job_type: type, job_status: status, job_ref: job.ref },
        defaults: { tasks: [], parts: [], inspections: [], findings: [], photos: [], comments: "" },
        catalog: [], history: [], can_edit: true, can_amend: false, report: null,
      };
      else if (url.pathname === "/api/settings/catalog") result = { items };
      else if (url.pathname === `/api/jobs/${jobId}/parts` && init?.method === "POST") {
        window.__partWrites.push(JSON.parse(init.body));
        result = { id: "saved-part" };
      }
      return new Response(JSON.stringify(result), { headers: { "Content-Type": "application/json" } });
    };
  }, { type, status, role, manual, jobId });
  await page.goto(`http://localhost:80/${type === "express_job" ? "express-jobs" : "jobs"}/${jobId}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
  const tabName = type === "express_job" ? "Work Items" : "Inspection";
  const tab = await page.$(`xpath/.//*[@role='tab' and normalize-space(.)='${tabName}']`);
  assert.ok(tab, `${errors.join("\n")}\n${await page.$eval("body", el => el.innerText)}`);
  await tab.evaluate(el => el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
  await page.waitForSelector('[role="tabpanel"][data-state="active"]');
  return { page, errors };
}

const button = (page, name) => page.locator(`xpath/.//button[normalize-space(.)='${name}']`);
const writes = page => page.evaluate(() => window.__partWrites);
async function openPicker(page, part = false) {
  // These two buttons include a subtitle.
  const trigger = await page.$(`xpath/.//button[.//p[normalize-space(.)='${part ? "Add Parts" : "Add Service"}']]`);
  assert.ok(trigger, await page.$eval("body", el => el.innerText));
  await trigger.click();
  const input = await page.waitForSelector(`[role="combobox"]#item-${part ? "part" : "service"}-description`);
  await input.click();
  await page.waitForSelector('[role="listbox"]');
  return input;
}
async function activeName(page, input) {
  return page.evaluate(el => document.getElementById(el.getAttribute("aria-activedescendant"))?.textContent, input);
}

test("service and parts pickers support desktop keys, custom text and safe submission", { timeout: 90_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    for (const type of ["service_job", "express_job"]) {
      const { page, errors } = await fixture(browser, { type, status: type === "express_job" ? "on_hold" : "qc" });
      let input = await openPicker(page);
      assert.equal(await input.evaluate(el => el.getAttribute("aria-expanded")), "true");
      assert.equal(await input.evaluate(el => document.getElementById(el.getAttribute("aria-controls"))?.getAttribute("role")), "listbox");
      assert.equal(await page.$$eval('[role="option"]', els => els.some(el => el.textContent.includes("Retired"))), false);
      await page.keyboard.press("ArrowDown");
      assert.match(await activeName(page, input), /Annual service/);
      await page.keyboard.press("ArrowDown");
      assert.match(await activeName(page, input), /Air filter/);
      await page.keyboard.press("ArrowUp");
      await page.keyboard.press("Enter");
      assert.equal(await input.evaluate(el => el.value), "Annual service");
      assert.equal(await input.evaluate(el => el.getAttribute("aria-expanded")), "false");
      assert.deepEqual(await writes(page), []);
      await button(page, "Add service").click();
      await page.waitForFunction(() => window.__partWrites.length === 1);
      assert.equal((await writes(page))[0].catalog_item_id, "service");

      input = await openPicker(page, true);
      assert.equal(await page.$$eval('[role="option"]', els => els.some(el => el.textContent.includes("Annual service"))), false);
      await page.keyboard.press("ArrowUp"); // Opening upward starts at the last choice.
      assert.match(await activeName(page, input), /Spare filter 24/);
      assert.ok(await page.$eval('[role="listbox"]', el => el.scrollTop > 0));
      await page.keyboard.press("ArrowDown"); // Wrap to the first part.
      assert.match(await activeName(page, input), /Air filter/);
      await page.keyboard.press("Enter");
      assert.equal(await input.evaluate(el => el.value), "Air filter");
      assert.equal((await writes(page)).length, 1, "Enter chose a part without adding it");
      await button(page, "Add part").click();
      await page.waitForFunction(() => window.__partWrites.length === 2);
      assert.deepEqual((await writes(page))[1], {
        description: "Air filter", qty: "1", unit_price: "25", part_number: "FLT-1", catalog_item_id: "part",
      });

      input = await openPicker(page, true);
      await input.type("Custom gasket");
      assert.equal(await page.$$eval('[role="option"]', els => els.length), 0);
      await page.keyboard.press("ArrowDown");
      assert.equal(await input.evaluate(el => el.getAttribute("aria-activedescendant")), null);
      await page.keyboard.press("Escape");
      assert.equal(await input.evaluate(el => el.value), "Custom gasket");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Tab");
      assert.equal(await page.$('[role="listbox"]'), null);
      // Price remains a normal editable field; no catalog id leaks into custom entry.
      await page.locator('input[placeholder="0.00"]').fill("12");
      await button(page, "Add part").click();
      await page.waitForFunction(() => window.__partWrites.length === 3);
      assert.equal((await writes(page))[2].description, "Custom gasket");
      assert.equal((await writes(page))[2].catalog_item_id, undefined);
      await page.waitForFunction(() => !document.querySelector('[data-testid="input-part-description"]'));
      input = await openPicker(page);
      await input.type("Custom diagnostic labour");
      await page.keyboard.press("Escape");
      assert.equal(await input.evaluate(el => el.value), "Custom diagnostic labour");
      // Both unified forms require an explicit price for custom entries.
      await page.locator("#item-service-price").fill("12");
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => window.__partWrites.length === 4, { timeout: 5000 })
        .catch(async error => { throw new Error(`${error.message}\n${JSON.stringify(await writes(page))}\n${await page.$eval("body", el => el.innerText)}`); });
      assert.equal((await writes(page))[3].description, "Custom diagnostic labour");
      assert.equal((await writes(page))[3].catalog_item_id, undefined);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});

test("mobile taps choose once and touch scrolling never selects", { timeout: 90_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const { page, errors } = await fixture(browser, { mobile: true, type: "express_job", status: "on_hold" });
    for (const part of [false, true]) {
      const input = await openPicker(page, part);
      const cdp = await page.createCDPSession();
      const list = await page.waitForSelector('[role="listbox"]');
      const rect = await list.boundingBox();
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height * 0.8;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (let n = 1; n <= 6; n++) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - n * 20 }] });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await page.waitForFunction(() => document.querySelector('[role="listbox"]')?.scrollTop > 0);
      assert.equal(await input.evaluate(el => el.value), "");
      assert.deepEqual(await writes(page), []);
      await input.type("Air filter");
      const choice = await page.waitForSelector('[role="option"]');
      await choice.tap();
      assert.equal(await input.evaluate(el => el.value), "Air filter");
      assert.equal(await page.$('[role="listbox"]'), null);
      assert.deepEqual(await writes(page), [], "Tap only chooses; Add remains explicit");
      await (part ? button(page, "Add part") : button(page, "Add service")).click();
      await page.waitForFunction(() => window.__partWrites.length === 1);
      assert.equal((await writes(page)).length, 1);
      // Reset only the fictional request recorder between the two picker journeys.
      await page.evaluate(() => { window.__partWrites = []; });
      await cdp.detach();
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("pending technician inspection and finance permissions still hide item entry", { timeout: 60_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    for (const options of [{ status: "on_hold" }, { role: "cashier" }, { status: "on_hold", manual: true }]) {
      const { page } = await fixture(browser, options);
      const canEdit = !!options.manual;
      assert.equal(await page.$$eval("button", els => els.some(el => el.textContent.includes("Add Service"))), canEdit);
      assert.equal(await page.$('[role="combobox"]#item-service-description'), null);
      await page.close();
    }
  } finally { await browser.close(); }
});
