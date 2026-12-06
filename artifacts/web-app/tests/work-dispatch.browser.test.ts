import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fullJobDetail } from "../src/lib/jobDetailQuery.fixture";

const require = createRequire(import.meta.url);
const lighthouseRequire = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(lighthouseRequire.resolve("puppeteer-core"));
const JOB = "11111111-1111-4111-8111-111111111111";
const QUOTE = "44444444-4444-4444-8444-444444444444";
const url = `http://localhost:80/quotations/${QUOTE}?tenant=demo-workshop`;

async function fixturePage(browser: any, options: {
  malformed?: unknown; invalidJson?: boolean; role?: string;
  assigned?: boolean; approved?: boolean; outOfSync?: boolean; sent?: boolean; slow?: boolean;
} = {}) {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error: Error) => errors.push(error.message));
  const detail = fullJobDetail();
  Object.assign(detail.job, { id: JOB, status: "qc", technician_id: options.assigned === false ? null : "tech-1", bay: "Bay 1" });
  detail.quotation!.status = options.approved === false ? "sent" : "approved";
  detail.quotationOutOfSync = !!options.outOfSync;
  if (!options.sent) detail.workDispatch = null;
  await page.evaluateOnNewDocument(({ options, detail, JOB, QUOTE }: any) => {
    localStorage.setItem("ceeda_session", JSON.stringify({
      sessionToken: "fictional", tenantId: "fixture", tenantSlug: "demo-workshop",
      role: options.role ?? "owner", name: "Dispatch tester", email: "dispatch@example.invalid",
    }));
    const w = window as any;
    w.__validDetail = !("malformed" in options) && !options.invalidJson;
    w.__requests = [];
    w.__detailRequests = 0;
    w.__releaseDetail = () => {};
    window.fetch = async (input, init) => {
      const path = new URL(typeof input === "string" ? input : (input as Request).url, location.origin).pathname;
      let result: unknown = { data: [], rows: [], items: [], total: 0, unread: 0 };
      if (init?.method === "POST" && path.startsWith(`/api/jobs/${JOB}/`)) w.__requests.push(path);
      if (path === `/api/jobs/${JOB}`) {
        w.__detailRequests++;
        if (options.slow) {
          await new Promise<void>(resolve => { w.__releaseDetail = resolve; });
          options.slow = false;
        }
        if (!w.__validDetail) {
          if (options.invalidJson) return new Response("<html>Unavailable</html>", { status: 200 });
          result = options.malformed;
        } else result = detail;
      } else if (path === `/api/quotations/${QUOTE}`) {
        result = {
          quotation: { id: QUOTE, ref: "QT-DISPATCH", status: "approved", created_at: new Date().toISOString(), total: "100", subtotal: "100" },
          linkedJobId: JOB, lineItems: [], advancePayments: [], approvalChanges: [], totalPaid: 0, balance: 100,
        };
      } else if (path.endsWith("/sent-history")) result = [];
      else if (path === `/api/jobs/${JOB}/dispatch-work`) {
        detail.workDispatch = { sent_at: new Date().toISOString(), sent_by: "owner" };
        result = { workDispatch: detail.workDispatch };
      }
      return new Response(JSON.stringify(result), { status: 200, headers: { "Content-Type": "application/json" } });
    };
  }, { options, detail, JOB, QUOTE });
  return { page, errors };
}

async function button(page: any, text: string) {
  await page.waitForFunction((label: string) =>
    [...document.querySelectorAll("button")].some(b => b.textContent?.trim() === label), {}, text).catch(async (error: Error) => {
      console.error(text, await page.evaluate(() => ({ text: document.body.innerText, requests: (window as any).__requests })));
      throw error;
    });
  return page.evaluateHandle((label: string) =>
    [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === label), text);
}

test("standalone dispatch rejects malformed 200s and recovers through Retry Job Card", { timeout: 120_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    for (const options of [{ malformed: {} }, { malformed: { job: null } }, { malformed: { job: { status: "qc" } } }, { invalidJson: true }]) {
      const { page, errors } = await fixturePage(browser, options);
      try {
        await page.goto(url, { waitUntil: "domcontentloaded" });
        const retry = await button(page, "Retry Job Card");
        assert.equal(await page.evaluate(() => (window as any).__requests.length), 0);
        assert.equal(await page.evaluate(() => [...document.querySelectorAll("button")].some(b => /Assign to Start|Force Start Work/.test(b.textContent ?? ""))), false);
        await page.evaluate(() => { (window as any).__validDetail = true; });
        await retry.click();
        await button(page, "Assign to Start");
        await page.waitForFunction(() => [...document.querySelectorAll("button")].some(b => b.textContent?.trim() === "Assign to Start" && !b.disabled));
        await page.waitForNetworkIdle();
        const assign = await button(page, "Assign to Start");
        await assign.focus();
        await page.keyboard.press("Enter");
        await button(page, "Sent to Technician — Awaiting Start");
        assert.deepEqual(await page.evaluate(() => (window as any).__requests), [`/api/jobs/${JOB}/dispatch-work`]);
        assert.deepEqual(errors, []);
      } finally { await page.close(); }
    }
  } finally { await browser.close(); }
});

test("standalone dispatch keeps loading, assignment, approval and force-start gates", { timeout: 120_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    for (const options of [{ slow: true }, { assigned: false }, { approved: false }, { outOfSync: true },
      { sent: true, role: "service_advisor" }, { sent: true, role: "admin" }, { sent: true, role: "owner" }]) {
      const { page, errors } = await fixturePage(browser, options);
      try {
        await page.goto(url, { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => (window as any).__detailRequests > 0);
        if (!options.slow) await page.waitForNetworkIdle();
        const control = await button(page, options.sent ? "Sent to Technician — Awaiting Start" : "Assign to Start");
        assert.equal(await control.evaluate((b: HTMLButtonElement) => b.disabled), true);
        const forceVisible = await page.evaluate(() => [...document.querySelectorAll("button")].some(b => b.textContent?.trim() === "Force Start Work"));
        assert.equal(forceVisible, !!options.sent && ["admin", "owner"].includes(options.role ?? ""));
        assert.equal(await page.evaluate(() => (window as any).__requests.length), 0);
        assert.deepEqual(errors, []);
      } finally { await page.close(); }
    }
  } finally { await browser.close(); }
});
