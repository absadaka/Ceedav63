import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
const require = createRequire(import.meta.url);
const lighthouseRequire = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(lighthouseRequire.resolve("puppeteer-core"));

const launch = () => puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true,
  protocolTimeout: 30000, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });

async function capture(page, name) {
  if (!process.env.SIGNUP_SCREENSHOT_DIR) return;
  await mkdir(process.env.SIGNUP_SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: `${process.env.SIGNUP_SCREENSHOT_DIR}/${name}.png` });
}

const PLANS = { plans: [
  { plan_key: "starter", name: "Starter", monthly_price: 50, annual_price: 42, description: "For smaller workshops",
    features: ["Up to 30 jobs per month", "Job cards"], badge: null, stripe_currency: "usd", has_monthly_price: true, has_annual_price: true, monthly_job_limit: 30 },
  { plan_key: "professional", name: "Professional", monthly_price: 170, annual_price: 160, description: "For busy workshops",
    features: ["Unlimited jobs per month", "Job cards"], badge: "Popular", stripe_currency: "usd", has_monthly_price: true, has_annual_price: true, monthly_job_limit: null },
  { plan_key: "enterprise", name: "Enterprise", monthly_price: null, annual_price: null, description: "Multi-site",
    features: ["Dedicated manager"], badge: null, stripe_currency: "usd", has_monthly_price: false, has_annual_price: false, monthly_job_limit: null },
] };

test("signup wizard asks team size, keeps it across back/next, and posts no plan", async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 950 });
    await page.evaluateOnNewDocument(() => {
      localStorage.clear();
      window.__calls = [];
      window.fetch = async (input, init = {}) => {
        const url = new URL(typeof input === "string" ? input : input.url, location.origin);
        const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
        window.__calls.push({ path: url.pathname, body });
        let result = {}; let status = 200;
        if (url.pathname === "/api/auth/check-email") result = { available: true };
        else if (url.pathname === "/api/onboarding") { result = { success: true, slug: "team-fx", redirectTo: "/dashboard?tenant=team-fx" }; status = 201; }
        else if (url.pathname === "/api/auth/login") result = { sessionToken: "fx", user: { id: "u", email: "t@example.invalid", name: "T", role: "owner", tenantId: "t" }, tenant: { slug: "team-fx", name: "Team" } };
        return new Response(JSON.stringify(result), { status, headers: { "Content-Type": "application/json" } });
      };
    });
    await page.goto("http://localhost:80/register", { waitUntil: "networkidle0" });
    assert.equal(await page.$eval('[role="progressbar"]', el => el.getAttribute("aria-valuemax")), "7");
    await page.type("#signup-name", "Team tester");
    await page.type("#signup-email", "t@example.invalid");
    await page.type("#signup-password", "FixtureOnly!2026");
    await page.click('button[form="step1-form"]');
    await page.waitForSelector("#step2-form");
    await page.evaluate(() => [...document.querySelectorAll("#step2-form button")].find(el => el.textContent.includes("Auto Mechanical")).click());
    await page.click('button[form="step2-form"]');
    await page.waitForSelector("#signup-business");
    assert.equal(await page.$("#signup-technicians"), null);
    assert.equal(await page.$("#signup-staff"), null);
    await page.type("#signup-business", "Team workshop");
    await page.click('button[form="step3-form"]');
    await page.waitForSelector("#step4-form");
    assert(await page.evaluate(() => document.body.innerText.includes("What's your team size?")));
    const labels = await page.$$eval('#step4-form [role="radio"]', els => els.map(e => e.textContent.trim()));
    assert.deepEqual(labels, ["I'm an independent", "2–5 people", "6–10 people", "11–20 people", "20+ people"]);
    assert.equal(await page.$eval('button[form="step4-form"]', b => b.disabled), true);
    await capture(page, "team-desktop");
    await page.setViewport({ width: 390, height: 844 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "team-size step fits a phone");
    await capture(page, "team-mobile");
    await page.setViewport({ width: 1280, height: 950 });
    await page.click('[data-testid="option-team-size-11_20"]');
    await page.click('button[form="step4-form"]');
    await page.waitForSelector("#step5-form");
    await page.click('button[aria-label="Go back to previous step"]');
    await page.waitForSelector("#step4-form");
    assert.equal(await page.$eval('[data-testid="option-team-size-11_20"]', b => b.getAttribute("aria-checked")), "true");
    await page.click('button[form="step4-form"]');
    await page.waitForSelector("#step5-form");
    await page.click('button[form="step5-form"]');
    await page.waitForSelector("#step6-form");
    await page.click('button[form="step6-form"]');
    await page.waitForFunction(() => !document.querySelector("#step7-form").parentElement.hidden);
    const launchText = await page.$eval("#step7-form", el => el.innerText);
    assert(launchText.includes("7-day free trial"));
    assert(!/Choose your plan|\/mo/.test(launchText));
    await page.click("#accept-terms");
    await page.click('button[form="step7-form"]');
    await page.waitForFunction(() => document.body.innerText.includes("Your business is set up!"));
    const calls = await page.evaluate(() => window.__calls);
    assert.equal(calls.filter(c => c.path === "/api/plans").length, 0);
    const posts = calls.filter(c => c.path === "/api/onboarding");
    assert.equal(posts.length, 1);
    const body = posts[0].body;
    assert.equal(body.shop.team_size, "11_20");
    assert.equal("plan" in body, false);
    assert.equal("technicians" in body.shop, false);
    assert.equal("workers" in body.shop, false);
  } finally {
    await browser.close();
  }
});

async function openExpired(browser, role) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 950 });
  await page.evaluateOnNewDocument((role, plans) => {
    if (!sessionStorage.getItem("__init")) {
      sessionStorage.setItem("__init", "1");
      localStorage.setItem("ceeda_session", JSON.stringify({ sessionToken: "fx", tenantId: "t", tenantSlug: "fx", name: "Tester", email: "x@example.invalid", role }));
    }
    window.__calls = [];
    window.fetch = async (input, init = {}) => {
      const url = new URL(typeof input === "string" ? input : input.url, location.origin);
      window.__calls.push({ path: url.pathname, method: init.method ?? "GET" });
      let result = {}; let status = 200;
      if (url.pathname === "/api/billing/access") result = { status: "trial", trial_ends_at: "2026-01-01T00:00:00Z", view_only: true };
      else if (url.pathname === "/api/plans") result = plans;
      else if (url.pathname === "/api/pricing-content") result = { shared_features: [{ text: "Job cards", icon: "clipboard" }], plan_features: {} };
      else if (url.pathname === "/api/settings") result = { tenant: { plan: "trial", status: "trial", trial_ends_at: "2026-01-01T00:00:00Z", timezone: "Asia/Dubai" } };
      else if (url.pathname === "/api/billing/usage") result = { plan: "trial", limit: null, used: 0, remaining: null, resets_at: "2027-01-01", timezone: "Asia/Dubai", can_create: false };
      else if (url.pathname.startsWith("/api/") && (init.method ?? "GET") !== "GET") { status = 402; result = { code: "trial_expired" }; }
      else if (url.pathname.startsWith("/api/")) result = { rows: [], total: 0, data: [] };
      return new Response(JSON.stringify(result), { status, headers: { "Content-Type": "application/json" } });
    };
  }, role, PLANS);
  await page.goto("http://localhost:80/customers?tenant=fx", { waitUntil: "networkidle0" });
  return page;
}

test("expired trial popup opens on read, dismisses once per session, and gives owners plan choices", async () => {
  const browser = await launch();
  try {
    const page = await openExpired(browser, "owner");
    await page.waitForSelector('[data-testid="dialog-trial-expired"]');
    await page.waitForSelector('[data-testid="card-plan-starter"]');
    const text = await page.$eval('[data-testid="dialog-trial-expired"]', el => el.innerText);
    assert(!/7-day|free trial on/i.test(text), "no new trial offer");
    assert.equal(await page.$('[data-testid="text-trial-starter"]'), null);
    assert(await page.$('[data-testid="text-allowance-professional"]'));
    assert(await page.$('[data-testid="button-trial-choose-starter"]'));
    assert(await page.$('[data-testid="button-trial-choose-professional"]'));
    assert.equal(await page.$eval('[data-testid="text-price-starter"]', el => el.textContent.trim()), "$50");
    assert.equal(await page.$eval('[data-testid="text-price-professional"]', el => el.textContent.trim()), "$170");
    assert(await page.$('[data-testid="banner-trial-expired"]'));
    await capture(page, "upgrade-desktop");
    await page.setViewport({ width: 390, height: 844 });
    assert(await page.$eval('[data-testid="dialog-trial-expired"]', el => el.scrollWidth <= el.clientWidth + 1), "pricing popup fits a phone");
    await capture(page, "upgrade-mobile");
    await page.setViewport({ width: 1280, height: 950 });
    await page.click('[data-testid="button-trial-expired-view"]');
    await page.waitForFunction(() => !document.querySelector('[data-testid="dialog-trial-expired"]'));
    await page.reload({ waitUntil: "networkidle0" });
    await new Promise(r => setTimeout(r, 800));
    assert.equal(await page.$('[data-testid="dialog-trial-expired"]'), null, "stays dismissed this session");
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("ceeda-trial-expired")));
    await page.waitForSelector('[data-testid="button-trial-choose-professional"]');
    await page.click('[data-testid="button-trial-choose-professional"]');
    await page.waitForFunction(() => location.pathname === "/settings/billing" && new URLSearchParams(location.search).get("plan") === "professional");
    await page.waitForSelector('[data-testid="notice-selected-plan"]');
    assert.equal(await page.$('[data-testid="dialog-trial-expired"]'), null, "hidden on Billing");
    await page.evaluate(() => sessionStorage.removeItem("ceeda_trial_expired_seen:fx"));
    await page.goto("http://localhost:80/pricing", { waitUntil: "networkidle0" });
    assert.equal(await page.$('[data-testid="dialog-trial-expired"]'), null, "expired sessions do not interrupt public pages");
  } finally {
    await browser.close();
  }
});

test("staff see the expired popup without billing actions", async () => {
  const browser = await launch();
  try {
    const page = await openExpired(browser, "admin");
    await page.waitForSelector('[data-testid="card-plan-starter"]');
    assert.equal(await page.$('[data-testid^="button-trial-choose-"]'), null);
    assert(await page.$('[data-testid="text-trial-ask-owner-starter"]'));
    assert.equal(await page.$('[data-testid="link-trial-expired-billing"]'), null);
    await page.click('[data-testid="button-trial-expired-close"]');
    await page.waitForFunction(() => !document.querySelector('[data-testid="dialog-trial-expired"]'));
  } finally {
    await browser.close();
  }
});
