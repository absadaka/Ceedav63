import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const lighthouseRequire = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(lighthouseRequire.resolve("puppeteer-core"));

// Browser-only fictional API responses; no real job, storage or session is altered.
test("Express initial check-in opens at Checked-in, uploads a photo and submits signed intake", { timeout: 90_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium",
    headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    for (const scenario of ["express", "service", "already-saved"]) {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") console.error(message.text()); });
      await page.setViewport({ width: 1280, height: 900 });
      await page.evaluateOnNewDocument(scenario => {
        localStorage.setItem("ceeda_session", JSON.stringify({ sessionToken: "fictional", tenantId: "fixture",
          tenantSlug: "demo-workshop", role: "owner", name: "Check-in tester", email: "checkin@example.invalid" }));
        const job = { id: "11111111-1111-4111-8111-111111111111", ref: "CHECKIN-FIXTURE",
          type: scenario === "service" ? "service_job" : "express_job",
          status: scenario === "service" ? "new" : "waiting", priority: "normal",
          client_name: "Fictional Customer", make: "Toyota", model: "Camry", fuel_type: "petrol",
          mileage_in: null, vehicle_mileage: null, customer_concern: "Oil change" };
        window.__writes = [];
        window.fetch = async (input, options = {}) => {
          const url = new URL(typeof input === "string" ? input : input.url, location.origin);
          let body = { data: [], items: [], rows: [], total: 0, unread: 0 };
          if (options.method && options.method !== "GET") {
            window.__writes.push({ path: url.pathname, method: options.method,
              body: typeof options.body === "string" ? JSON.parse(options.body) : null });
            if (url.pathname.endsWith("/uploads")) body = { uploadURL: "https://example.invalid/fixture-upload",
              objectPath: "/objects/uploads/11111111-1111-4111-8111-111111111111", ticket: "fictional-ticket" };
            else body = { record: { version: 1 }, status: "waiting" };
          } else if (url.pathname.startsWith("/api/job-reports/job/")) body = {
            context: { job_ref: job.ref }, report: null, history: [], catalog: [], can_create: false, can_edit: false,
          };
          else if (url.pathname.endsWith("/check-in")) body = { advisors: [], record: scenario === "already-saved" ? { version: 1 } : null,
            terms: { version: "check-in-authorization-1", text: "Fictional test authorization." } };
          else if (url.pathname === "/api/jobs/" + job.id) body = {
            job, parts: [], photos: [], statusHistory: [], assignments: [], timeLogs: [], totalMinutes: 0,
            quotation: null, invoices: [], techNotes: [], reportNotes: [],
          };
          return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
        };
      }, scenario);
      await page.goto(`http://localhost:80/${scenario === "service" ? "jobs" : "express-jobs"}/11111111-1111-4111-8111-111111111111?tenant=demo-workshop`, { waitUntil: "networkidle0" });
      const clickText = text => page.evaluate(text => {
        const button = [...document.querySelectorAll("button")].find(el => el.textContent.trim() === text);
        if (!button) throw Error(`Missing button: ${text}\n${document.body.innerText.slice(-2500)}`);
        button.click();
      }, text);
      await clickText(scenario === "service" ? "Start Check-in" : "Complete Check-in");
      if (scenario === "already-saved") {
        await page.waitForFunction(() => document.body.innerText.includes("already has a saved check-in"));
        assert.equal(await page.$('input[aria-label="Mileage at check-in (km)"]'), null);
      } else {
        await page.waitForSelector('input[aria-label="Mileage at check-in (km)"]');
        assert.equal(await page.evaluate(() => document.body.innerText.includes("no longer New")), false);
        assert.ok(await page.evaluate(() => document.querySelector(".checkin-form").innerText.includes(
          location.pathname.startsWith("/express-jobs") ? "Complete initial check-in" : "New › Check In")));
        if (scenario === "express") {
          await page.type('[aria-label="Mileage at check-in (km)"]', "12345");
          await page.type('[aria-label="Service requirements"]', "Oil change");
          await clickText("Type Name");
          await page.type('[aria-label="Typed customer signature"]', "Fictional Customer");
          await page.$eval('[aria-label="Valuables confirmation"]', el => el.click());
          await page.$eval('[aria-label="Accept terms and conditions"]', el => el.click());
          await clickText("Photos (optional)");
          await page.evaluate(() => {
            const input = document.querySelector('input[type="file"][multiple]');
            const transfer = new DataTransfer();
            transfer.items.add(new File([Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII="), c => c.charCodeAt(0))], "fixture.png", { type: "image/png" }));
            input.files = transfer.files;
            input.dispatchEvent(new Event("change", { bubbles: true }));
          });
          await clickText("Complete Check-In");
          await page.waitForFunction(() => window.__writes.some(w => w.path.endsWith("/check-in") && w.method === "POST"));
          const writes = await page.evaluate(() => window.__writes);
          assert.ok(writes.some(w => w.path.endsWith("/check-in/uploads")));
          assert.ok(writes.some(w => w.method === "PUT" && w.path === "/fixture-upload"));
          const saved = writes.find(w => w.path.endsWith("/check-in")).body;
          assert.equal(saved.mileage, 12345);
          assert.equal(saved.signature.name, "Fictional Customer");
          assert.equal(saved.photos.length, 1);
        }
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});
