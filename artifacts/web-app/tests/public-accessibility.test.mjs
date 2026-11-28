import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

// Reuse the browser driver supplied by this workspace's Lighthouse dependency.
const require = createRequire(import.meta.url);
const lighthouseRequire = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(lighthouseRequire.resolve("puppeteer-core"));
const baseUrl = process.env.TEST_BASE_URL;
const executablePath = process.env.BROWSER_PATH;
if (!baseUrl || !executablePath) {
  throw new Error("Set TEST_BASE_URL to the running preview and BROWSER_PATH to Chromium.");
}

test("public mobile navigation and registration expose accessible state", async () => {
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(baseUrl, { waitUntil: "networkidle2" });
    const menu = 'button[aria-label="Toggle menu"]';
    assert.equal(await page.$eval(menu, el => el.getAttribute("aria-expanded")), "false");
    await page.focus(menu);
    await page.keyboard.press("Enter");
    assert.equal(await page.$eval(menu, el => el.getAttribute("aria-expanded")), "true");
    assert.equal(await page.$eval(menu, el => !!document.getElementById(el.getAttribute("aria-controls"))), true);
    const features = '#public-mobile-navigation button[aria-controls="public-mobile-features"]';
    assert.equal(await page.$eval(features, el => el.getAttribute("aria-expanded")), "false");
    await page.focus(features);
    await page.keyboard.press("Space");
    assert.equal(await page.$eval(features, el => el.getAttribute("aria-expanded")), "true");
    assert.equal(await page.$eval(features, el => !!document.getElementById(el.getAttribute("aria-controls"))), true);
    await page.keyboard.press("Space");
    assert.equal(await page.$eval(features, el => el.getAttribute("aria-expanded")), "false");
    await page.focus(menu);
    await page.keyboard.press("Enter");
    assert.equal(await page.$eval(menu, el => el.getAttribute("aria-expanded")), "false");

    let available = false;
    await page.setRequestInterception(true);
    page.on("request", request => {
      if (request.url().includes("/api/auth/check-email")) {
        void request.respond({ status: 200, contentType: "application/json", body: JSON.stringify({ available }) });
      } else {
        void request.continue();
      }
    });
    await page.goto(new URL("/register", baseUrl).href, { waitUntil: "networkidle2" });
    const labels = ["Account", "Shop type", "Business", "Locale", "Services", "Launch"];
    const checkProgress = async (step) => {
      await page.waitForSelector(`[role="progressbar"][aria-valuenow="${step}"]`);
      const state = await page.$eval('[role="progressbar"]', el => ({
        name: el.getAttribute("aria-label"),
        min: el.getAttribute("aria-valuemin"),
        max: el.getAttribute("aria-valuemax"),
        text: el.getAttribute("aria-valuetext"),
      }));
      assert.deepEqual(state, { name: "Registration progress", min: "1", max: "6", text: `Step ${step} of 6: ${labels[step - 1]}` });
    };
    await checkProgress(1);
    assert.equal(await page.$eval("#signup-email-error", el => el.textContent), "");
    await page.type("#signup-name", "Accessibility Test");
    await page.type("#signup-email", "accessibility@example.com");
    await page.type("#signup-password", "Example-only-password123!");
    await page.click('button[form="step1-form"]');
    await page.waitForFunction(() => document.querySelector("#signup-email").getAttribute("aria-invalid") === "true");
    assert.equal(await page.$eval("#signup-email", el => el.getAttribute("aria-describedby")), "signup-email-error");
    assert.equal(await page.$eval("#signup-email-error", el => el.getAttribute("role")), "alert");
    assert.match(await page.$eval("#signup-email-error", el => el.textContent), /An account with this email already exists/);
    // The loading button is briefly disabled; validation must not rely on focus transfer.
    assert.equal(await page.$eval("#signup-email", el => el === document.activeElement), false);
    await page.type("#signup-email", "x");
    assert.equal(await page.$eval("#signup-email", el => el.getAttribute("aria-invalid")), "false");
    assert.equal(await page.$eval("#signup-email", el => el.getAttribute("aria-describedby")), null);
    assert.equal(await page.$eval("#signup-email-error", el => el.textContent), "");
    available = true;
    await page.click('button[form="step1-form"]');
    await checkProgress(2);
    await page.click('button[aria-pressed="false"]');
    await page.click('button[form="step2-form"]');
    await checkProgress(3);
    await page.type("#signup-business", "Accessibility Test Workshop");
    await page.click('button[form="step3-form"]');
    await checkProgress(4);
    await page.click('button[form="step4-form"]');
    await checkProgress(5);
    const service = 'input[aria-label="Service name"]:not(:disabled)';
    await page.focus(service);
    await page.keyboard.press("Tab");
    await page.keyboard.down("Shift");
    await page.keyboard.press("Tab");
    await page.keyboard.up("Shift");
    const focus = await page.$eval(service, el => ({
      active: document.activeElement === el,
      visible: el.matches(":focus-visible"),
      shadow: getComputedStyle(el).boxShadow,
    }));
    assert.equal(focus.active, true);
    assert.equal(focus.visible, true);
    assert.notEqual(focus.shadow, "none");
    assert.match(focus.shadow, /2px/);
    await page.click('button[form="step5-form"]');
    await checkProgress(6);
    await page.click('button[aria-label="Go back to previous step"]');
    await checkProgress(5);
    // Stop before Launch: this test must never create a real account.
  } finally {
    await browser.close();
  }
});
