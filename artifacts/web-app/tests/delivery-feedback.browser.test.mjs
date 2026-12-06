import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
const require = createRequire(import.meta.url);
const lr = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(lr.resolve("puppeteer-core"));

test("Workshop shows separate post-delivery feedback and can turn thank-you emails off", { timeout: 60000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem("ceeda_session", JSON.stringify({ sessionToken: "fixture-session",
        tenantSlug: "demo-workshop", tenantId: "fixture", role: "owner", name: "Feedback fixture", email: "fixture@example.invalid" }));
      window.__savedComms = null;
      window.fetch = async (input, init = {}) => {
        const url = new URL(typeof input === "string" ? input : input.url, location.origin);
        let body = { data: [], items: [], total: 0, unread: 0 };
        if (url.pathname === "/api/settings") body = { tenant: { id: "fixture", slug: "demo-workshop", name: "Fixture Workshop", plan: "fixture", status: "active" },
          settings: { notifications: { delivery_thank_you: { email: false } } }, integrations: {} };
        else if (url.pathname === "/api/workshop/categories") body = { tenant_id: "fixture", categories: [] };
        else if (url.pathname === "/api/settings/comms" && init.method === "PATCH") {
          window.__savedComms = JSON.parse(init.body); body = { ok: true };
        } else if (url.pathname.startsWith("/api/job-reports/")) {
          const context = { job_id: "fixture-job", job_ref: "JC-FIXTURE", job_type: "service_job", job_status: "delivered",
            vehicle: "", vin: "", plate: "", customer_name: "Synthetic customer", technician_name: "", workshop_name: "Fixture Workshop" };
          body = { context, defaults: { tasks: [], parts: [], inspections: [], findings: [], photos: [], comments: "" },
            catalog: [], history: [], report: null, can_edit: false, can_review: false, can_share: false };
        } else if (url.pathname === "/api/jobs/fixture-job") body = {
          job: { id: "fixture-job", ref: "JC-FIXTURE", type: location.search.includes("handover-express") ? "express_job" : "service_job", status: location.search.includes("handover-") ? "invoiced" : "delivered", priority: "normal", client_name: "Synthetic customer", created_at: "2026-12-05T10:00:00Z" },
          handover: { rating: 5, feedback: "Signed at collection", recordedAt: "2026-12-05T10:00:00Z", recordedByName: "Fixture Owner" },
          deliveryFeedback: { rating: 2, feedback: "Separate email response", submittedAt: "2026-12-05T11:00:00Z", handoverAt: "2026-12-05T10:00:00Z" },
          parts: [], invoices: location.search.includes("handover-") ? [{ id: "fixture-invoice", status: "paid", total: "100.00", paid_amount: "100.00" }] : [], techNotes: [], reportNotes: [], photos: [], assignments: [], timeLogs: [], statusHistory: [], totalMinutes: 0,
        };
        // Signature request is intentionally not rendered; no customer storage is read.
        return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
      };
    });
    await page.goto("http://localhost:80/settings/comms?tenant=demo-workshop", { waitUntil: "networkidle0" });
    await page.waitForFunction(() => document.body.textContent.includes("Signed delivery thank-you & feedback"));
    const toggle = await page.evaluateHandle(() => {
      const label = [...document.querySelectorAll("*")].find(el => el.childNodes.length === 1 && el.textContent === "Signed delivery thank-you & feedback");
      return label?.closest("tr")?.querySelector('[role="switch"]') ?? label?.parentElement?.parentElement?.querySelector('[role="switch"]');
    });
    const switchEl = toggle.asElement();
    assert.ok(switchEl, "Thank-you email toggle exists");
    assert.equal(await switchEl.evaluate(el => el.getAttribute("aria-checked")), "false", "Saved opt-out is loaded");
    await switchEl.click();
    await page.evaluate(() => [...document.querySelectorAll("button")].find(el => el.textContent.includes("Save")).click());
    await page.waitForFunction(() => window.__savedComms !== null);
    assert.equal(await page.evaluate(() => window.__savedComms.notifications.delivery_thank_you.email), true);

    await page.goto("http://localhost:80/jobs/fixture-job?tenant=demo-workshop", { waitUntil: "networkidle0" });
    await page.waitForSelector('[data-testid="delivery-email-feedback"]', { timeout: 10000 }).catch(async err => {
      throw new Error(`${err.message}\n${errors.join("\n")}\n${await page.evaluate(() => document.body.innerText.slice(-2500))}`);
    });
    assert.match(await page.$eval('[data-testid="delivery-email-feedback"]', el => el.textContent), /Overall experience 2\/5/);
    assert.match(await page.$eval('[data-testid="delivery-handover-record"]', el => el.textContent), /Customer rating 5\/5/);
    for (const express of [true, false]) {
      await page.goto(`http://localhost:80/${express ? "express-jobs" : "jobs"}/fixture-job?tenant=demo-workshop&handover-${express ? "express" : "standard"}`, { waitUntil: "networkidle0" });
      await page.waitForFunction(() => [...document.querySelectorAll("button")].some(el => el.textContent.trim() === "Deliver the Vehicle"));
      await page.evaluate(() => [...document.querySelectorAll("button")].find(el => el.textContent.trim() === "Deliver the Vehicle").click());
      await page.waitForSelector('[data-testid="button-complete-delivery"]');
      const colors = await page.$eval('[data-testid="button-complete-delivery"]', el => {
        const css = getComputedStyle(el);
        return { background: css.backgroundColor, text: css.color, border: css.borderTopColor, disabled: el.disabled };
      });
      assert.equal(colors.background, express ? "rgb(255, 92, 0)" : "rgb(22, 26, 255)");
      assert.equal(colors.border, colors.background, "Button border matches its fill");
      assert.equal(colors.text, express ? "rgb(45, 16, 0)" : "rgb(255, 255, 255)");
      assert.equal(colors.disabled, true, "Handover requirements still gate delivery");
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("Customer rates a signed delivery from a phone without signing in", {
  timeout: 45000, skip: !process.env.DELIVERY_FEEDBACK_FIXTURE_FILE,
}, async () => {
  // Explicit isolated development fixture only; never point this at a real customer's link.
  const fixture = JSON.parse(await readFile(process.env.DELIVERY_FEEDBACK_FIXTURE_FILE, "utf8"));
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(`http://localhost:80${fixture.path}`, { waitUntil: "networkidle0" });
    assert.equal((await page.$$('input[name="rating"]')).length, 5);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.click('input[name="rating"][value="3"]');
    await page.type('textarea[name="feedback"]', "Synthetic browser feedback");
    await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }), page.click('button[type="submit"]')]);
    assert.match(await page.$eval("main", el => el.textContent), /Thank you for your feedback/);
    await page.goto(`http://localhost:80${fixture.path}`, { waitUntil: "networkidle0" });
    assert.match(await page.$eval("main", el => el.textContent), /Thank you for your feedback/);
    assert.equal((await page.$$('input[name="rating"]')).length, 0);
  } finally { await browser.close(); }
});
