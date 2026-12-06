import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const lighthouseRequire = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(lighthouseRequire.resolve("puppeteer-core"));

test("wizard tracks confirmed Cancel, real unload, and SPA exits without counting progress or OAuth", async () => {
  const browser = await puppeteer.launch({
    executablePath: "/repl/tools/bin/chromium", headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  });
  const events = [];
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 950 });
    await page.setRequestInterception(true);
    let emailAvailable = true;
    page.on("request", request => {
      const url = new URL(request.url());
      if (url.pathname === "/src/lib/analytics.ts") {
        return void request.respond({
          contentType: "application/javascript",
          body: `
            export function trackEvent(event, properties, options) {
              navigator.sendBeacon("/__signup-test-events", JSON.stringify({event, properties, options}));
            }
            export function identifyUser() {}
            export function resetAnalytics() {}
          `,
        });
      }
      if (url.pathname === "/__signup-test-events") {
        events.push(JSON.parse(request.postData()));
        return void request.respond({ status: 204 });
      }
      if (url.pathname === "/api/auth/check-email") {
        return void request.respond({ contentType: "application/json", body: JSON.stringify({ available: emailAvailable }) });
      }
      if (url.pathname === "/api/auth/google") {
        return void request.respond({ contentType: "text/html", body: "OAuth fixture" });
      }
      void request.continue();
    });
    const abandoned = () => events.filter(event => event.event === "signup_abandoned");
    const settle = () => new Promise(resolve => setTimeout(resolve, 150));
    const open = async () => {
      await page.goto("http://localhost:80/register", { waitUntil: "networkidle0" });
      await page.waitForSelector("#signup-name");
      events.length = 0;
    };
    const cancel = async accept => {
      page.once("dialog", dialog => accept ? dialog.accept() : dialog.dismiss());
      await page.evaluate(() => [...document.querySelectorAll("button")]
        .find(node => node.textContent.trim() === "Cancel").click());
    };
    const account = async () => {
      await page.type("#signup-name", "Signup fixture");
      await page.type("#signup-email", "signup-fixture@example.invalid");
      await page.type("#signup-password", "FixtureOnly!2026");
      await page.click('button[form="step1-form"]');
    };

    await open();
    await settle();
    assert.equal(abandoned().length, 0, "Mount does not count as abandonment");
    await cancel(false);
    await settle();
    assert.equal(abandoned().length, 0, "Dismissing confirmation does not abandon");
    await account();
    await page.waitForSelector("#step2-form");
    await page.click('#step2-form button[aria-pressed]');
    await page.click('button[form="step2-form"]');
    await page.waitForSelector("#step3-form");
    await settle();
    assert.equal(abandoned().length, 0, "Advancing does not abandon");
    await cancel(true);
    await page.waitForFunction(() => location.pathname === "/");
    await settle();
    assert.equal(abandoned().length, 1, "Cancel and unload are deduplicated");
    assert.deepEqual(abandoned()[0], {
      event: "signup_abandoned",
      properties: { step: 3, step_name: "business", reason: "cancel" },
      options: { transport: "sendBeacon", send_instantly: true },
    });

    await open();
    await account();
    await page.waitForSelector("#step2-form");
    await page.goto("http://localhost:80/legal", { waitUntil: "networkidle0" });
    assert.equal(abandoned().length, 1);
    assert.deepEqual(abandoned()[0].properties, { step: 2, step_name: "shop_type", reason: "page_unload" });

    await open();
    emailAvailable = false;
    await account();
    await page.waitForSelector("#signup-email-error a");
    await page.click("#signup-email-error a");
    await page.waitForFunction(() => location.pathname === "/auth");
    await page.waitForSelector("#email");
    await settle();
    assert.equal(abandoned().length, 1);
    assert.equal(abandoned()[0].properties.reason, "navigation");

    await open();
    await page.evaluate(() => [...document.querySelectorAll("button")]
      .find(node => node.textContent.includes("Continue with Google")).click());
    await page.waitForFunction(() => location.pathname === "/api/auth/google");
    await settle();
    assert.equal(abandoned().length, 0, "Continuing signup through Google is not abandonment");
  } finally {
    await browser.close();
  }
});
