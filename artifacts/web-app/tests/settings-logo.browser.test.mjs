import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const lighthouseRequire = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(lighthouseRequire.resolve("puppeteer-core"));

test("Settings edits existing logos, preserves branding on failure, persists changes and removes logos", async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"], protocolTimeout: 30000 });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));
    await page.setViewport({ width: 1280, height: 950 });
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem("ceeda_session", JSON.stringify({ sessionToken: "fixture-session",
        tenantSlug: "demo-workshop", tenantId: "fixture", role: "owner", name: "Logo tester", email: "logo@example.invalid" }));
      window.__calls = [];
      if (!sessionStorage.getItem("fixture_logo_initialized")) {
        const canvas = document.createElement("canvas"); canvas.width = canvas.height = 512;
        const ctx = canvas.getContext("2d"); ctx.fillStyle = "#6345db"; ctx.fillRect(80, 160, 352, 192);
        sessionStorage.setItem("fixture_logo", canvas.toDataURL());
        sessionStorage.setItem("fixture_logo_initialized", "yes");
      }
      window.fetch = async (input, init = {}) => {
        const url = new URL(typeof input === "string" ? input : input.url, location.origin);
        const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
        window.__calls.push({ path: url.pathname, method: init.method, body,
          token: new Headers(init.headers).get("x-session-token"), tenant: url.searchParams.get("tenant") });
        let result = { data: [], items: [], total: 0, unread: 0 };
        let status = 200;
        if (url.pathname === "/api/settings") result = { tenant: {
          id: "fixture", slug: "demo-workshop", name: "Logo workshop", plan: "fixture", status: "active",
          logo_url: sessionStorage.getItem("fixture_logo") || null,
        }, settings: {} };
        else if (url.pathname === "/api/storage/uploads/request-url") result = {
          uploadURL: "/api/storage/uploads/content?token=fixture", objectPath: "/objects/uploads/settings-logo",
        };
        else if (url.pathname === "/api/storage/uploads/content") {
          if (window.__failUpload) { status = 503; }
          else window.__newLogo = await new Promise(resolve => {
            const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsDataURL(init.body);
          });
        } else if (url.pathname === "/api/settings/logo") {
          sessionStorage.setItem("fixture_logo", window.__newLogo);
          result = { logo_url: window.__newLogo };
        } else if (url.pathname === "/api/settings/business" && init.method === "PATCH") {
          if (body.logo_url === null) sessionStorage.setItem("fixture_logo", "");
          result = { ok: true };
        }
        return new Response(JSON.stringify(result), { status, headers: { "Content-Type": "application/json" } });
      };
    });
    await page.goto("http://localhost:80/settings/business?tenant=demo-workshop", { waitUntil: "networkidle0" });
    const edit = 'button[aria-label="Edit workshop logo"]';
    await page.waitForSelector(edit);
    const original = await page.$eval(`${edit} img`, el => el.src);
    const nameInput = 'input[placeholder="Al-Rashidi Auto Services"]';
    await page.focus(nameInput);
    await page.keyboard.down("Control");
    await page.keyboard.press("KeyA");
    await page.keyboard.up("Control");
    await page.type(nameInput, "Unsaved workshop name");
    const modalButton = text => page.evaluate(text => [...document.querySelectorAll('[role="dialog"] button')]
      .find(el => el.textContent.trim() === text).click(), text);
    await page.click(edit);
    await page.waitForSelector('[role="dialog"] canvas');
    await modalButton("Rotate 90");
    await modalButton("Cancel");
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
    assert.equal(await page.$eval(`${edit} img`, el => el.src), original);
    assert.equal(await page.evaluate(() => window.__calls.some(c => c.path === "/api/storage/uploads/request-url")), false);

    await page.click(edit);
    await page.waitForSelector('[role="dialog"] canvas');
    await modalButton("Rotate 90");
    await page.evaluate(() => { window.__failUpload = true; });
    await modalButton("Save logo");
    await page.waitForFunction(() => document.querySelector('[role="dialog"]').innerText.includes("Could not upload"));
    assert.equal(await page.$eval(`${edit} img`, el => el.src), original);
    await page.evaluate(() => { window.__failUpload = false; });
    await modalButton("Save logo");
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
    assert.notEqual(await page.$eval(`${edit} img`, el => el.src), original);
    assert.equal(await page.$eval(nameInput, el => el.value), "Unsaved workshop name");
    const calls = await page.evaluate(() => window.__calls);
    assert(calls.filter(c => c.path === "/api/storage/uploads/request-url")
      .every(c => c.token === "fixture-session" && c.tenant === "demo-workshop" && c.body.contentType === "image/png"));
    assert.deepEqual(calls.find(c => c.path === "/api/settings/logo").body, { logoPath: "/objects/uploads/settings-logo" });

    const changed = await page.$eval(`${edit} img`, el => el.src);
    await page.reload({ waitUntil: "networkidle0" });
    await page.waitForSelector(edit);
    assert.equal(await page.$eval(`${edit} img`, el => el.src), changed);
    await page.setViewport({ width: 390, height: 844 });
    await page.click(edit);
    await page.waitForSelector('[role="dialog"] canvas');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await modalButton("Cancel");
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
    await page.evaluate(() => [...document.querySelectorAll("button")].find(el => el.textContent.trim() === "Remove").click());
    await page.waitForSelector('button[aria-label="Upload workshop logo"]');
    const removed = await page.evaluate(() => window.__calls.find(c => c.path === "/api/settings/business"));
    assert.deepEqual(removed.body, { logo_url: null });
    assert.equal(removed.token, "fixture-session");
    await page.reload({ waitUntil: "networkidle0" });
    await page.waitForSelector('button[aria-label="Upload workshop logo"]');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
