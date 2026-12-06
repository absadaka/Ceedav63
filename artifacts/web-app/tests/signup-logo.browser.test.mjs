import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const lighthouseRequire = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(lighthouseRequire.resolve("puppeteer-core"));

test("signup edits a large logo and retries its authenticated upload without another signup", async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true,
    protocolTimeout: 30000, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));
    await page.setViewport({ width: 1280, height: 950 });
    await page.evaluateOnNewDocument(() => {
      localStorage.clear();
      window.__calls = [];
      window.__uploadAttempts = 0;
      window.fetch = async (input, init = {}) => {
        const url = new URL(typeof input === "string" ? input : input.url, location.origin);
        const headers = new Headers(init.headers);
        const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
        window.__calls.push({ path: url.pathname, method: init.method, body,
          tenant: url.searchParams.get("tenant"), token: headers.get("x-session-token"),
          byteLength: init.body instanceof Blob ? init.body.size : 0 });
        let result = {};
        let status = 200;
        if (url.pathname === "/api/auth/check-email") result = { exists: false, available: true };
        else if (url.pathname === "/api/onboarding") {
          result = { success: true, slug: "logo-fixture", redirectTo: "/dashboard?tenant=logo-fixture" };
          status = 201;
        } else if (url.pathname === "/api/auth/login") result = {
          sessionToken: "fixture-session", user: { id: "fixture-owner", email: "logo@example.invalid",
            name: "Logo tester", role: "owner", tenantId: "fixture" },
          tenant: { slug: "logo-fixture", name: "Logo workshop" },
        };
        else if (url.pathname === "/api/storage/uploads/request-url") result = {
          uploadURL: "/api/storage/uploads/content?token=fixture", objectPath: "/objects/uploads/fixture-logo",
        };
        else if (url.pathname === "/api/storage/uploads/content") {
          window.__uploadAttempts++;
          if (window.__uploadAttempts === 1) { status = 503; result = { error: "Fixture interruption" }; }
        } else if (url.pathname === "/api/settings/logo") result = { logo_url: "/api/storage/objects/uploads/fixture-logo" };
        return new Response(JSON.stringify(result), { status, headers: { "Content-Type": "application/json" } });
      };
    });
    await page.goto("http://localhost:80/register", { waitUntil: "networkidle0" });
    await page.type("#signup-name", "Logo tester");
    await page.type("#signup-email", "logo@example.invalid");
    await page.type("#signup-password", "FixtureOnly!2026");
    await page.click('button[form="step1-form"]');
    await page.waitForSelector("#step2-form");
    await page.evaluate(() => [...document.querySelectorAll("#step2-form button")]
      .find(el => el.textContent.includes("Auto Mechanical")).click());
    await page.click('button[form="step2-form"]');
    await page.waitForSelector("#signup-business");
    await page.type("#signup-business", "Logo workshop");
    await page.click('button[form="step3-form"]');
    await page.waitForSelector("#step4-form");
    await page.click('[data-testid="option-team-size-2_5"]');
    await page.click('button[form="step4-form"]');
    await page.waitForSelector("#step5-form");
    await page.click('button[form="step5-form"]');
    await page.waitForSelector("#step6-form");
    await page.click('button[form="step6-form"]');
    await page.waitForFunction(() => !document.querySelector("#step7-form").parentElement.hidden);
    for (const invalid of ["type", "size", "corrupt"]) {
      await page.evaluate(kind => {
        const file = kind === "type" ? new File(["not an image"], "logo.txt", { type: "text/plain" })
          : kind === "size" ? new File([new Uint8Array(2 * 1024 * 1024 + 1)], "large.png", { type: "image/png" })
          : new File(["broken image"], "broken.png", { type: "image/png" });
        const dt = new DataTransfer(); dt.items.add(file);
        const input = document.querySelector('#step7-form input[type="file"]');
        input.files = dt.files; input.dispatchEvent(new Event("change", { bubbles: true }));
      }, invalid);
      await page.waitForFunction(kind => document.querySelector("#step7-form").innerText.includes(
        kind === "type" ? "Unsupported file type" : kind === "size" ? "Maximum size is 2 MB" : "could not be read",
      ), {}, invalid);
      assert.equal(await page.$('[role="dialog"]'), null);
    }

    // A 1.4 MB wide logo reproduces the original request-size trigger.
    const originalBytes = await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 1400; canvas.height = 260;
      const ctx = canvas.getContext("2d");
      const pixels = ctx.createImageData(canvas.width, canvas.height);
      let seed = 41;
      for (let i = 0; i < pixels.data.length; i += 4) {
        for (let j = 0; j < 3; j++) {
          seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
          pixels.data[i + j] = seed >>> 24;
        }
        pixels.data[i + 3] = 255;
      }
      ctx.putImageData(pixels, 0, 0);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
      window.__originalLogo = new File([blob], "wide-logo.png", { type: "image/png" });
      const dt = new DataTransfer(); dt.items.add(window.__originalLogo);
      const input = document.querySelector('#step7-form input[type="file"]');
      input.files = dt.files; input.dispatchEvent(new Event("change", { bubbles: true }));
      return blob.size;
    });
    assert(originalBytes > 102400 && originalBytes < 2 * 1024 * 1024);
    await page.waitForSelector('[role="dialog"] canvas');
    const button = async text => page.evaluate(text => {
      const scope = document.querySelector('[role="dialog"]') ?? document;
      const candidates = [...scope.querySelectorAll("button")].filter(b => b.textContent.trim() === text && b.getClientRects().length);
      if (!candidates.length) throw Error(`No visible button ${text}`);
      candidates[0].click();
    }, text);
    await button("Save logo");
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
    await page.waitForFunction(() => {
      const img = document.querySelector('#step7-form img[alt$=" logo"]');
      return img?.complete && img.naturalWidth > 0;
    });
    const previewInfo = await page.evaluate(() => {
      const img = document.querySelector('#step7-form img[alt$=" logo"]');
      const canvas = document.createElement("canvas"); canvas.width = canvas.height = 512;
      const ctx = canvas.getContext("2d"); ctx.drawImage(img, 0, 0);
      return { width: img.naturalWidth, height: img.naturalHeight,
        cornerAlpha: ctx.getImageData(0, 0, 1, 1).data[3], src: img.src };
    });
    assert.equal(previewInfo.width, 512); assert.equal(previewInfo.height, 512);
    assert.equal(previewInfo.cornerAlpha, 0);
    await button("Edit");
    await page.waitForSelector('[role="dialog"]');
    await page.evaluate(() => {
      const zoom = document.querySelector('[role="dialog"] input[type="range"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(zoom, "1.6"); zoom.dispatchEvent(new Event("input", { bubbles: true }));
      zoom.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await button("Cancel");
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
    assert.equal(await page.$eval('#step7-form img[alt$=" logo"]', img => img.src), previewInfo.src);
    await button("Edit");
    await page.waitForSelector('[role="dialog"]');
    assert.equal(await page.$eval('[role="dialog"] input[type="range"]', el => el.value), "1");
    await button("Rotate 90");
    await button("Reset / Fit");
    await page.setViewport({ width: 390, height: 844 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await button("Save logo");
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
    await page.setViewport({ width: 1280, height: 950 });

    // Back/forward retains the original so Edit remains available.
    await page.evaluate(() => [...document.querySelectorAll('button[aria-label="Go back to previous step"]')]
      .find(el => el.getClientRects().length).click());
    await page.waitForSelector("#step6-form");
    await page.click('button[form="step6-form"]');
    await page.waitForFunction(() => !document.querySelector("#step7-form").parentElement.hidden);
    await page.click('#step7-form button[aria-label="Edit workshop logo"]');
    await page.waitForSelector('[role="dialog"]'); await button("Cancel");
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
    await button("Remove");
    assert.equal(await page.$('#step7-form img[alt$=" logo"]'), null);
    await page.evaluate(() => {
      const dt = new DataTransfer(); dt.items.add(window.__originalLogo);
      const input = document.querySelector('#step7-form input[type="file"]');
      input.files = dt.files; input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await page.waitForSelector('[role="dialog"]');
    await button("Save logo");
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
    await page.click('#accept-terms');
    await page.click('button[form="step7-form"]');
    await page.waitForFunction(() => document.body.innerText.includes("Your workshop has been created."));
    assert.equal(await page.evaluate(() => window.__calls.filter(c => c.path === "/api/onboarding").length), 1);
    const request = await page.evaluate(() => window.__calls.find(c => c.path === "/api/onboarding"));
    assert.equal("logo_base64" in request.body, false);
    assert.equal(request.body.shop.team_size, "2_5");
    assert.equal("plan" in request.body, false);
    assert(JSON.stringify(request.body).length < 102400);
    await page.click('button[form="step7-form"]');
    await page.waitForFunction(() => document.body.innerText.includes("Your business is set up!"));
    const calls = await page.evaluate(() => window.__calls);
    assert.equal(calls.filter(c => c.path === "/api/onboarding").length, 1);
    const permits = calls.filter(c => c.path === "/api/storage/uploads/request-url");
    assert.equal(permits.length, 2);
    assert(permits.every(c => c.token === "fixture-session" && c.tenant === "logo-fixture"));
    assert(permits.every(c => c.body.contentType === "image/png" && c.body.size > 0));
    const content = calls.filter(c => c.path === "/api/storage/uploads/content");
    assert(content.every((c, i) => c.byteLength === permits[i].body.size));
    const saved = calls.find(c => c.path === "/api/settings/logo");
    assert.equal(saved.token, "fixture-session");
    assert.deepEqual(saved.body, { logoPath: "/objects/uploads/fixture-logo" });
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("ceeda_session")).tenantLogoUrl),
      "/api/storage/objects/uploads/fixture-logo");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
