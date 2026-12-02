import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const tools = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(tools.resolve("puppeteer-core"));

test("New Booking is visible on Job Cards and opens the booking form", { timeout: 60_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium",
    headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem("ceeda_session", JSON.stringify({ sessionToken: "fictional",
        tenantId: "fixture", tenantSlug: "demo-workshop", role: "owner",
        name: "Booking tester", email: "booking@example.invalid" }));
      window.fetch = async () => new Response(JSON.stringify({
        new: [], waiting: [], on_hold: [], qc: [], in_progress: [], waiting_parts: [],
        completed: [], invoiced: [], paid: [], delivered: [], data: [], rows: [], items: [],
      }), { headers: { "Content-Type": "application/json" } });
    });
    for (const width of [1360, 390]) {
      await page.setViewport({ width, height: 900 });
      await page.goto("http://localhost:80/jobs?tenant=demo-workshop", { waitUntil: "networkidle0" });
      const button = await page.waitForSelector("xpath/.//button[normalize-space(.)='New Booking']");
      assert.ok(await button.isIntersectingViewport(), `Button visible at ${width}px`);
      await button.click();
      await page.waitForSelector('[role="dialog"]');
      assert.match(await page.$eval('[role="dialog"]', el => el.innerText), /New booking/);
      const jobCard = await page.waitForSelector("xpath/.//*[@role='dialog']//button[contains(.,'Full service with quotation')]");
      await jobCard.click();
      assert.match(await page.$eval('[role="dialog"]', el => el.innerText), /Create booking/);
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
