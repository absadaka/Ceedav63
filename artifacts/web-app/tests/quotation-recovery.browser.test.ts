import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fullJobDetail } from "../src/lib/jobDetailQuery.fixture";
import { quotationDetailFixture } from "../src/lib/quotationDetailQuery.fixture";

const require = createRequire(import.meta.url);
const tools = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(tools.resolve("puppeteer-core"));

test("quotation Retry recovers from HTTP and malformed responses without losing loaded details or edits",
  { timeout: 120_000 }, async () => {
    const browser = await puppeteer.launch({
      executablePath: "/repl/tools/bin/chromium", headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    try {
      for (const width of [1360, 390]) {
        const page = await browser.newPage();
        await page.setViewport({ width, height: 900 });
        const errors: string[] = [];
        page.on("pageerror", (error: Error) => errors.push(error.message));
        const job = fullJobDetail();
        job.job.status = "qc";
        job.invoices = [];
        const quote = quotationDetailFixture();
        await page.evaluateOnNewDocument(({ job, quote }) => {
          localStorage.setItem("ceeda_session", JSON.stringify({
            sessionToken: "fictional", tenantId: "tenant-1", tenantSlug: "demo-workshop",
            role: "owner", name: "Quotation tester", email: "quotation@example.invalid",
          }));
          const state = window as any;
          state.__quoteMode = "http";
          state.__quoteCalls = 0;
          window.fetch = async (input: any) => {
            const url = new URL(typeof input === "string" ? input : input.url, location.origin);
            let body: any = { data: [], rows: [], items: [], total: 0, unread: 0 };
            let status = 200;
            if (url.pathname === "/api/jobs/job-test") body = job;
            else if (url.pathname === "/api/quotations/quote-1") {
              state.__quoteCalls++;
              body = structuredClone(quote);
              if (state.__quoteMode === "http") {
                status = 503;
                body = { error: "Database unavailable" };
              } else if (state.__quoteMode === "lines") body.lineItems = [null];
              else if (state.__quoteMode === "payments") body.advancePayments = {};
              else if (state.__quoteMode === "recovered") body.quotation.notes = "Fresh recovered quotation";
            } else if (url.pathname.startsWith("/api/job-reports/")) body = {
              context: { job_id: "job-test", job_type: "service_job", job_status: "qc", job_ref: "JOB-001" },
              defaults: { tasks: [], parts: [], inspections: [], findings: [], photos: [], comments: "" },
              catalog: [], history: [], can_edit: true, can_amend: false, report: null,
            };
            return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
          };
        }, { job, quote });
        await page.goto("http://localhost:80/jobs/job-test?tenant=demo-workshop", { waitUntil: "networkidle0" });
        const quotationTab = await page.$("xpath/.//*[@role='tab' and normalize-space(.)='Quotation']");
        assert.ok(quotationTab, await page.$eval("body", (el: HTMLElement) => el.innerText));
        await quotationTab.evaluate((el: HTMLElement) => el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
        const panel = '[role="tabpanel"][data-state="active"]';
        const text = () => page.$eval(panel, (el: HTMLElement) => el.innerText);
        const click = (name: string) => page.locator(`xpath/.//*[@role='tabpanel' and @data-state='active']//button[normalize-space(.)='${name}']`).click();
        await page.waitForFunction(() => document.querySelector('[role="tabpanel"][data-state="active"]')?.textContent?.includes("Could not load quotation"));
        assert.match(await text(), /server could not load this quotation/);
        assert.doesNotMatch(await text(), /Quotation not found|Oil service|NaN/);
        for (const mode of ["lines", "payments", "valid"]) {
          await page.evaluate((mode: string) => { (window as any).__quoteMode = mode; }, mode);
          await click("Retry");
          await page.waitForFunction((success: boolean) => {
            const content = document.querySelector('[role="tabpanel"][data-state="active"]')?.textContent ?? "";
            return success ? content.includes("Oil service") : content.includes("incomplete quotation details");
          }, {}, mode === "valid");
          if (mode !== "valid") assert.doesNotMatch(await text(), /Quotation not found|Oil service|NaN/);
        }
        assert.match(await text(), /105\.00/);
        assert.equal(await page.$(`${panel} [role="alert"]`), null);
        // Keep an unsaved edit open while refresh validation fails.
        await click("Add item");
        const description = await page.waitForSelector(`${panel} input[placeholder="Search catalog or type description…"]`);
        await description.type("Unsaved custom item");
        await page.evaluate(() => { (window as any).__quoteMode = "payments"; });
        await page.click(`${panel} button[title="Refresh status"]`);
        await page.waitForFunction(() => document.querySelector('[role="tabpanel"][data-state="active"]')?.textContent?.includes("Could not refresh quotation"));
        assert.match(await text(), /last successfully loaded details/);
        assert.match(await text(), /Oil service/);
        assert.equal(await description.evaluate((el: HTMLInputElement) => el.value), "Unsaved custom item");
        await page.evaluate(() => { (window as any).__quoteMode = "recovered"; });
        await click("Retry");
        await page.waitForFunction(() => document.querySelector('[role="tabpanel"][data-state="active"]')?.textContent?.includes("Fresh recovered quotation"));
        assert.equal(await page.$(`${panel} [role="alert"]`), null);
        assert.equal(await description.evaluate((el: HTMLInputElement) => el.value), "Unsaved custom item");
        assert.deepEqual(errors, []);
        await page.close();
      }
    } finally {
      await browser.close();
    }
  });
