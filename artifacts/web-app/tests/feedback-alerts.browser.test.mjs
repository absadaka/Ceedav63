import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const lr = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(lr.resolve("puppeteer-core"));

test("Managers configure internal alerts, reload settings, and open a linked Express job", { timeout: 60000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem("ceeda_session", JSON.stringify({ userId: "fixture-user", sessionToken: "fixture",
        tenantSlug: "demo-workshop", tenantId: "fixture", role: "owner", name: "Alert Fixture", email: "fixture@example.invalid" }));
      window.__reads = [];
      window.fetch = async (input, init = {}) => {
        const url = new URL(typeof input === "string" ? input : input.url, location.origin);
        let body = { data: [], items: [], total: 0, unread: 0, alerts: [] };
        if (url.pathname === "/api/settings") body = {
          tenant: { id: "fixture", slug: "demo-workshop", name: "Fixture Workshop", status: "active" },
          settings: { notifications: { feedback_alert: JSON.parse(localStorage.getItem("fixture-alert-settings") || '{"enabled":false,"threshold":2}') } },
          integrations: {},
        };
        else if (url.pathname === "/api/settings/feedback-alerts") {
          localStorage.setItem("fixture-alert-settings", init.body); body = { ok: true };
        } else if (url.pathname === "/api/workshop/categories") body = { tenant_id: "fixture", categories: [] };
        else if (url.pathname === "/api/delivery-feedback-alerts") body = {
          unread: localStorage.getItem("fixture-alert-read") ? 0 : 1,
          alerts: localStorage.getItem("fixture-alert-read") ? [] : [{
            id: "00000000-0000-4000-8000-000000000001", jobId: "fixture-express",
            jobRef: "EX-FIXTURE", jobType: "express_job", rating: 2, submittedAt: "2026-12-05T10:00:00Z",
          }],
        };
        else if (url.pathname.endsWith("/read")) {
          window.__reads.push({ path: url.pathname, ...JSON.parse(init.body) });
          localStorage.setItem("fixture-alert-read", "true"); body = { ok: true };
        } else if (url.pathname === "/api/jobs/fixture-express") body = {
          job: { id: "fixture-express", ref: "EX-FIXTURE", type: "express_job", status: "delivered", priority: "normal", created_at: "2026-12-05T10:00:00Z" },
          parts: [], invoices: [], techNotes: [], reportNotes: [], photos: [], assignments: [], timeLogs: [], statusHistory: [], totalMinutes: 0,
          handover: { rating: 5, feedback: "Signed at collection", recordedAt: "2026-12-05T09:00:00Z", recordedByName: "Fixture Owner" },
          deliveryFeedback: { rating: 2, feedback: "Email response", submittedAt: "2026-12-05T10:00:00Z" },
        };
        else if (url.pathname.startsWith("/api/job-reports/")) body = {
          context: { job_id: "fixture-express", job_ref: "EX-FIXTURE", job_type: "express_job", job_status: "delivered", vehicle: "", vin: "", plate: "", workshop_name: "Fixture Workshop" },
          defaults: { tasks: [], parts: [], inspections: [], findings: [], photos: [], comments: "" },
          catalog: [], history: [], report: null, can_edit: false, can_review: false, can_share: false,
        };
        return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
      };
    });
    await page.goto("http://localhost:80/settings/comms?tenant=demo-workshop", { waitUntil: "networkidle0" });
    await page.waitForSelector("#feedback-alert-enabled");
    assert.equal(await page.$eval("#feedback-alert-enabled", el => el.getAttribute("aria-checked")), "false");
    assert.equal(await page.$eval("#feedback-alert-threshold", el => el.value), "2");
    await page.click("#feedback-alert-enabled");
    await page.$eval("#feedback-alert-threshold", el => el.select());
    await page.type("#feedback-alert-threshold", "3");
    await page.evaluate(() => [...document.querySelectorAll("button")].find(el => el.textContent === "Save internal alerts").click());
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("fixture-alert-settings") || "{}").threshold === 3);
    await page.reload({ waitUntil: "networkidle0" });
    await page.waitForSelector("#feedback-alert-enabled");
    assert.equal(await page.$eval("#feedback-alert-enabled", el => el.getAttribute("aria-checked")), "true");
    assert.equal(await page.$eval("#feedback-alert-threshold", el => el.value), "3");
    // Phone layout and the same notification menu.
    await page.setViewport({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.click('button[aria-label="1 unread notifications"]');
    await page.waitForSelector('[role="menu"]');
    assert.match(await page.$eval('[role="menu"]', el => el.textContent), /EX-FIXTURE · Experience 2\/5/);
    await page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].find(el => el.textContent.includes("EX-FIXTURE")).click());
    await page.waitForFunction(() => location.pathname === "/express-jobs/fixture-express");
    assert.equal(await page.evaluate(() => window.__reads[0].tenant), "demo-workshop");
    await page.waitForSelector('[data-testid="delivery-email-feedback"]');
    assert.match(await page.$eval('[data-testid="delivery-email-feedback"]', el => el.textContent), /Overall experience 2\/5/);
    assert.match(await page.$eval('[data-testid="delivery-handover-record"]', el => el.textContent), /Customer rating 5\/5/);
    await page.waitForSelector('button[aria-label="Notifications"]');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
