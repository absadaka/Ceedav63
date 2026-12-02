import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const lighthouseRequire = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(lighthouseRequire.resolve("puppeteer-core"));

// Fictional browser-only fixtures. Live synchronization and revision safety use a separate DB integration test.
test("Express shows imported work without retired sections, while Job Cards keep the full report", { timeout: 90_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium",
    headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    for (const jobType of ["express_job", "service_job"]) {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.setViewport({ width: 1360, height: 950 });
      await page.evaluateOnNewDocument(jobType => {
        localStorage.setItem("ceeda_session", JSON.stringify({ sessionToken: "fictional", tenantId: "fixture",
          tenantSlug: "demo-workshop", role: "owner", name: "Report tester", email: "report@example.invalid" }));
        const job = { id: "11111111-1111-4111-8111-111111111111", ref: "REPORT-FIXTURE", type: jobType,
          status: jobType === "express_job" ? "on_hold" : "in_progress", priority: "normal", client_name: "Fictional Customer" };
        const body = {
          tasks: [{ id: "task", source_id: "service", description: "New Inspection service", status: "not_completed", reason: "" }],
          parts: [{ id: "part", source_id: "material", name: "New Inspection filter", quantity: 2, unit: "", status: "not_installed" }],
          inspections: [{ id: "check", name: "Brakes", status: "not_inspected", reading: null, unit: "", comments: "" }],
          findings: [], photos: [], comments: "Existing comments",
        };
        window.__lockedReport = new URLSearchParams(location.search).has("locked");
        window.fetch = async input => {
          const url = new URL(typeof input === "string" ? input : input.url, location.origin);
          let result = { data: [], rows: [], items: [], total: 0, unread: 0 };
          if (url.pathname.startsWith("/api/job-reports/")) {
            const context = { job_id: job.id, job_ref: job.ref, job_type: jobType, job_status: job.status,
              vehicle: "", vin: "", plate: "", customer_name: "Fictional Customer", technician_name: "Technician", workshop_name: "Fixture" };
            result = { context, defaults: { ...body, tasks: window.__lockedReport
              ? [...body.tasks, { id: "late-task", source_id: "late-source", description: "Later Inspection service", status: "not_completed", reason: "" }]
              : body.tasks }, catalog: [], history: [], can_edit: !window.__lockedReport, can_amend: window.__lockedReport,
              report: { id: "22222222-2222-4222-8222-222222222222", revision: 1, version: 1,
                status: window.__lockedReport ? "approved" : "draft", context, body },
            };
          } else if (url.pathname === "/api/jobs/" + job.id) result = {
            job, parts: [], photos: [], statusHistory: [], assignments: [], timeLogs: [], totalMinutes: 0,
            quotation: null, invoices: [], techNotes: [], reportNotes: [],
          };
          return new Response(JSON.stringify(result), { headers: { "Content-Type": "application/json" } });
        };
      }, jobType);
      const route = `http://localhost:80/${jobType === "express_job" ? "express-jobs" : "jobs"}/11111111-1111-4111-8111-111111111111?tenant=demo-workshop`;
      await page.goto(route, { waitUntil: "networkidle0" });
      const openReport = () => page.evaluate(() => {
        const tab = [...document.querySelectorAll('[role="tab"]')].find(t => t.textContent === "Job Report");
        if (!tab) throw Error("Missing Job Report tab");
        tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      });
      await openReport();
      await page.waitForSelector('[data-testid="section-tasks"]');
      assert.ok(await page.evaluate(() => document.body.innerText.includes("New Inspection service")));
      assert.ok(await page.evaluate(() => document.body.innerText.includes("New Inspection filter")));
      assert.equal(await page.$eval('[data-testid="input-comments"]', el => el.value), "Existing comments");
      for (const section of ["inspections", "findings", "photos"])
        assert.equal(!!await page.$(`[data-testid="section-${section}"]`), jobType !== "express_job");
      await page.setViewport({ width: 390, height: 844 });
      assert.ok(await page.$('[data-testid="section-parts"]'));
      if (jobType === "express_job") {
        await page.goto(route + "&locked=1", { waitUntil: "networkidle0" });
        await openReport();
        await page.waitForFunction(() => document.body.innerText.includes("Later Inspection service"));
        assert.ok(await page.evaluate(() => document.body.innerText.includes("Create an amendment")));
        assert.equal(await page.$eval('[data-testid="section-tasks"]', el => el.innerText.includes("Later Inspection service")), false);
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});
