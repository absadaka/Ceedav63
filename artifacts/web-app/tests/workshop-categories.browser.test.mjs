import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const lighthouseRequire = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(lighthouseRequire.resolve("puppeteer-core"));

test("signup shows nine categories, supports multiple selection and deduplicates service suggestions", async () => {
  const browser = await puppeteer.launch({
    executablePath: "/repl/tools/bin/chromium", headless: true, protocolTimeout: 30000,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.setViewport({ width: 1280, height: 950 });
    await page.evaluateOnNewDocument(() => {
      localStorage.clear();
      window.fetch = async (input) => {
        const url = new URL(typeof input === "string" ? input : input.url, location.origin);
        const result = url.pathname === "/api/plans" ? { plans: [{
          plan_key: "fixture", name: "Fixture plan", monthly_price: "19", features: [],
        }] } : { exists: false, available: true };
        return new Response(JSON.stringify(result), { status: 200, headers: { "Content-Type": "application/json" } });
      };
    });
    await page.goto("http://localhost:80/register", { waitUntil: "networkidle0" });
    await page.type("#signup-name", "Category fixture");
    await page.type("#signup-email", "category-fixture@example.invalid");
    await page.type("#signup-password", "FixtureOnly!2026");
    await page.click('button[form="step1-form"]');
    await page.waitForSelector("#step2-form");
    const labels = await page.$$eval("#step2-form button[aria-pressed]", nodes => nodes.map(node => node.textContent.trim()));
    assert.deepEqual(labels, [
      "General Auto Repair", "Auto Mechanical", "Bodywork & Painting", "Tires & Wheel Services",
      "Electrical & Battery", "Car Care & Detailing", "EV & Hybrid Specialists", "Mobile Mechanics", "Motorcycle Repair",
    ]);
    assert.equal(await page.$eval('button[form="step2-form"]', node => node.disabled), true);
    const select = text => page.evaluate(text => [...document.querySelectorAll("#step2-form button")]
      .find(node => node.querySelector("p")?.textContent.trim() === text).click(), text);
    await select("General Auto Repair");
    assert.equal(await page.$eval('button[form="step2-form"]', node => node.disabled), false);
    await select("Auto Mechanical");
    await select("EV & Hybrid Specialists");
    assert.equal((await page.$$('#step2-form button[aria-pressed="true"]')).length, 3);
    await select("EV & Hybrid Specialists");
    assert.equal((await page.$$('#step2-form button[aria-pressed="true"]')).length, 2);
    await page.setViewport({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await page.setViewport({ width: 1280, height: 950 });
    await page.click('button[form="step2-form"]');
    await page.waitForSelector("#step3-form");
    await page.type("#signup-business", "Category fixture workshop");
    await page.click('button[form="step3-form"]');
    await page.waitForSelector("#step4-form");
    await page.click('button[form="step4-form"]');
    await page.waitForSelector("#step5-form");
    const names = await page.$$eval('#step5-form input[type="text"]', nodes => nodes.map(node => node.value).filter(Boolean));
    assert.ok(names.includes("Oil Change – Full Synthetic"), "Relevant presets are suggested");
    assert.equal(names.filter(name => name === "Oil Change – Full Synthetic").length, 1, "Overlapping categories do not duplicate services");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
