import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const lr = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(lr.resolve("puppeteer-core"));

test("owners can filter satisfaction, page responses and follow correctly scoped job links", { timeout: 60000 }, async () => {
  const browser = await puppeteer.launch({
    executablePath: "/repl/tools/bin/chromium", headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem("ceeda_session", JSON.stringify({
        sessionToken: "synthetic-session", tenantId: "synthetic-tenant", tenantSlug: "synthetic-workshop",
        role: "owner", name: "Synthetic Owner", email: "fixture@example.invalid",
      }));
      window.__feedbackRequests = [];
      window.__feedbackFailure = false;
      window.fetch = async input => {
        const url = new URL(typeof input === "string" ? input : input.url, location.origin);
        let body = { data: [], items: [], total: 0, unread: 0 };
        let status = 200;
        if (url.pathname === "/api/settings") body = {
          tenant: { id: "synthetic-tenant", slug: "synthetic-workshop", name: "Synthetic Workshop", plan: "fixture", status: "active" },
          settings: {}, integrations: {},
        };
        if (url.pathname === "/api/workshop/categories") body = { tenant_id: "synthetic-tenant", categories: [] };
        if (url.pathname === "/api/customer-satisfaction") {
          window.__feedbackRequests.push(url.search);
          if (window.__feedbackFailure) { body = { error: "Synthetic unavailable" }; status = 500; }
          else {
            const filtered = url.searchParams.has("from") || url.searchParams.has("to");
            const currentPage = Number(url.searchParams.get("page") || 1);
            const responses = Array.from({ length: currentPage === 2 ? 1 : 25 }, (_, i) => ({
              jobId: `synthetic-job-${i}`, jobRef: `${i % 2 ? "EXP" : "JC"}-${i}`,
              jobType: i % 2 ? "express_job" : "service_job", rating: 4,
              feedback: i === 0 ? "<script>private feedback</script>" : "",
              submittedAt: "2026-12-05T23:59:59.000Z",
            }));
            body = { averageRating: filtered ? null : 4, responseCount: filtered ? 0 : 26,
              page: currentPage, pageSize: 25, responses: filtered ? [] : responses };
          }
        }
        return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
      };
    });
    await page.goto("http://localhost:80/customer-satisfaction?tenant=synthetic-workshop", { waitUntil: "networkidle0" });
    await page.waitForSelector('[data-testid="text-average-rating"]');
    assert.equal(await page.$eval('[data-testid="text-average-rating"]', el => el.textContent), "4.0");
    assert.equal(await page.$eval('[data-testid="text-response-count"]', el => el.textContent), "26");
    const text = await page.$eval("body", el => el.textContent);
    assert.match(text, /signed handover documents.*not included or combined/s);
    assert.match(text, /<script>private feedback<\/script>/);
    assert.match(text, /2026-12-05 23:59 UTC/);
    const links = await page.$$eval('li a[href*="synthetic-job"]', els => els.map(el => el.getAttribute("href")));
    assert.equal(links[0], "/jobs/synthetic-job-0?tenant=synthetic-workshop");
    assert.equal(links[1], "/express-jobs/synthetic-job-1?tenant=synthetic-workshop");
    await page.click('[data-testid="button-next-page"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="text-page"]')?.textContent.includes("26–26"));
    assert.equal(await page.$eval('[data-testid="text-response-count"]', el => el.textContent), "26");
    // Native input setter and bubbling change exercise the actual controlled React input.
    await page.$eval("#cs-from", el => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "2026-12-05");
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForSelector('[data-testid="state-empty"]');
    assert.match(await page.$eval('[data-testid="text-average-rating"]', el => el.textContent), /—/);
    assert.equal(await page.evaluate(() => new URLSearchParams(window.__feedbackRequests.at(-1)).get("page")), "1");
    await page.click('[data-testid="button-clear-filters"]');
    await page.waitForSelector('[data-testid="button-next-page"]');
    await page.setViewport({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.goto("http://localhost:80/synthetic-workshop/customer-satisfaction", { waitUntil: "networkidle0" });
    await page.waitForSelector('[data-testid="text-response-count"]');
    assert.equal(await page.$eval('[data-testid="text-response-count"]', el => el.textContent), "26");
    await page.evaluate(() => { window.__feedbackFailure = true; });
    await page.click('[data-testid="button-refresh"]');
    await page.waitForFunction(() => document.body.textContent.includes("Couldn't refresh. Showing the last loaded results."));
    assert.equal(await page.$eval('[data-testid="text-response-count"]', el => el.textContent), "26");
    await page.evaluate(() => { window.__feedbackFailure = false; });
    await page.click('[data-testid="button-refresh"]');
    await page.waitForFunction(() => !document.body.textContent.includes("Couldn't refresh. Showing the last loaded results."));
    assert.deepEqual(errors, []);
    // A non-manager direct link must not even request satisfaction data.
    await page.evaluate(() => {
      const session = JSON.parse(localStorage.getItem("ceeda_session"));
      localStorage.setItem("ceeda_session", JSON.stringify({ ...session, role: "cashier" }));
    });
    // Override the initial owner fixture for the next document.
    await page.evaluateOnNewDocument(() => {
      const session = JSON.parse(localStorage.getItem("ceeda_session"));
      localStorage.setItem("ceeda_session", JSON.stringify({ ...session, role: "cashier" }));
    });
    await page.goto("http://localhost:80/customer-satisfaction?tenant=synthetic-workshop", { waitUntil: "networkidle0" });
    await page.waitForFunction(() => location.pathname === "/dashboard");
    assert.deepEqual(await page.evaluate(() => window.__feedbackRequests), []);
  } finally { await browser.close(); }
});
