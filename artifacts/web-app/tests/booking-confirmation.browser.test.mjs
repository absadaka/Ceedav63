import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const tools = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(tools.resolve("puppeteer-core"));

test("new bookings stay in Bookings; Confirmed creates a New Job Card with separate vehicle intake", { timeout: 100_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const page = await browser.newPage(), errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") console.error("Browser:", message.text()); });
    await page.setViewport({ width: 1360, height: 950 });
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem("ceeda_session", JSON.stringify({ sessionToken: "fictional", tenantId: "fixture",
        tenantSlug: "demo-workshop", role: "owner", name: "Confirmation tester", email: "confirm@example.invalid" }));
      const bookingId = "33333333-3333-4333-8333-333333333333", jobId = "11111111-1111-4111-8111-111111111111";
      const booking = { id: bookingId, ref: "BK-CONFIRM-FIXTURE", booking_type: "service_job",
        scheduled_at: new Date().toISOString(), created_at: new Date().toISOString(), source: "phone",
        client_name: "Test Customer", plate_number: "CONFIRM-123", vehicle_make: "Toyota", vehicle_model: "Camry", notes: "Check brakes" };
      const job = { id: jobId, ref: "JC-CONFIRM-FIXTURE", type: "service_job", status: "new", priority: "normal",
        client_name: booking.client_name, plate_number: booking.plate_number, make: "Toyota", model: "Camry",
        created_at: booking.created_at, bay: null, technician_id: null, customer_concern: booking.notes };
      window.__failConfirmation = false;
      window.fetch = async (input, init) => {
        const url = new URL(typeof input === "string" ? input : input.url, location.origin);
        let result = { data: [], rows: [], items: [], total: 0, unread: 0 }, status = 200;
        const savedBooking = () => ({ ...booking, status: localStorage.fixtureConfirmed ? "confirmed" : "pending" });
        if (url.pathname === "/api/bookings") {
          if (init?.method === "POST") { localStorage.setItem("fixtureCreated", "yes"); result = { booking: savedBooking() }; status = 201; }
          else result = { rows: localStorage.fixtureCreated ? [savedBooking()] : [], total: localStorage.fixtureCreated ? 1 : 0, summary: [] };
        } else if (url.pathname === `/api/bookings/${bookingId}/status`) {
          if (JSON.parse(init.body).status !== "confirmed") throw Error("Job Card booking must be confirmed, not checked in");
          if (window.__failConfirmation) { result = { error: "Fixture allowance reached" }; status = 402; }
          else { localStorage.setItem("fixtureConfirmed", "yes"); result = { booking: savedBooking(), job }; }
        } else if (url.pathname === `/api/bookings/${bookingId}`) result = { booking: savedBooking(), activity: [] };
        else if (url.pathname === "/api/jobs/kanban") result = {
          new: localStorage.fixtureConfirmed ? [job] : [], waiting: [], on_hold: [], qc: [], in_progress: [],
          waiting_parts: [], completed: [], invoiced: [], paid: [], delivered: [],
        };
        else if (url.pathname === "/api/jobs") result = { data: localStorage.fixtureConfirmed ? [job] : [], total: localStorage.fixtureConfirmed ? 1 : 0 };
        else if (url.pathname === "/api/clients") result = { data: [{ id: "client", name: "Test Customer" }] };
        else if (url.pathname === "/api/vehicles") result = { rows: [{ id: "vehicle", plate: "CONFIRM-123", make: "Toyota", model: "Camry" }] };
        else if (url.pathname === `/api/jobs/${jobId}/check-in`) result = { record: null };
        else if (url.pathname === `/api/jobs/${jobId}`) result = { job, parts: [], photos: [], statusHistory: [], assignments: [],
          timeLogs: [], totalMinutes: 0, quotation: null, invoices: [], techNotes: [], reportNotes: [] };
        else if (url.pathname.startsWith("/api/job-reports/")) result = {
          context: { job_id: jobId, job_ref: job.ref, job_type: "service_job", job_status: "new",
            vehicle: "", vin: "", plate: "CONFIRM-123", customer_name: "Test Customer", technician_name: "", workshop_name: "Fixture" },
          defaults: { tasks: [], parts: [], inspections: [], findings: [], photos: [], comments: "" },
          report: null, catalog: [], history: [], can_edit: false,
        };
        return new Response(JSON.stringify(result), { status, headers: { "Content-Type": "application/json" } });
      };
    });
    const goto = path => page.goto(`http://localhost:80/${path}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
    const click = async text => (await page.waitForSelector(`xpath/.//button[normalize-space(.)='${text}']`)).click();
    await goto("bookings");
    await click("New booking");
    await (await page.waitForSelector("xpath/.//*[@role='dialog']//button[contains(.,'Full service with quotation')]")).click();
    await (await page.waitForSelector("xpath/.//*[@role='dialog']//button[@role='combobox'][contains(.,'Search customer')]")).click();
    await (await page.waitForSelector("xpath/.//*[@role='option'][contains(.,'Test Customer')]")).click();
    await page.waitForFunction(() => !document.querySelector('[role="option"]'));
    await (await page.waitForSelector("xpath/.//*[@role='dialog']//button[@role='combobox'][contains(.,'Search vehicle')]")).evaluate(el => el.click());
    await (await page.waitForSelector("xpath/.//*[@role='option'][contains(.,'CONFIRM-123')]")).click();
    await click("Create booking");
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
    await click("List");
    await page.waitForFunction(() => document.querySelector("tbody")?.innerText.includes("BK-CONFIRM-FIXTURE"));
    assert.match(await page.$eval("tbody", el => el.innerText), /New Booking/);
    await goto("jobs");
    assert.doesNotMatch(await page.$eval('[data-board-lane="new"]', el => el.innerText), /BK-CONFIRM-FIXTURE|JC-CONFIRM-FIXTURE/);
    await goto("bookings/33333333-3333-4333-8333-333333333333");
    await click("Change Status");
    assert.equal(await page.$("xpath/.//*[@role='menuitem'][contains(.,'Checked In')]"), null, "New Job Card bookings cannot skip confirmation");
    await page.evaluate(() => { window.__failConfirmation = true; });
    await (await page.waitForSelector("xpath/.//*[@role='menuitem'][normalize-space(.)='Confirmed']")).click();
    await page.waitForFunction(() => document.body.innerText.includes("Fixture allowance reached"));
    assert.equal(await page.evaluate(() => localStorage.fixtureConfirmed), undefined);
    await page.evaluate(() => { window.__failConfirmation = false; });
    await click("Change Status");
    await (await page.waitForSelector("xpath/.//*[@role='menuitem'][normalize-space(.)='Confirmed']")).click();
    await page.waitForFunction(() => localStorage.fixtureConfirmed === "yes");
    await page.waitForFunction(() => document.body.innerText.includes("Job Card ready under New"));
    assert.equal(await page.$('[role="dialog"]'), null, "Confirmation does not start vehicle intake");
    await goto("jobs");
    await page.waitForFunction(() => document.querySelector('[data-board-lane="new"]')?.innerText.includes("JC-CONFIRM-FIXTURE"));
    assert.doesNotMatch(await page.$eval('[data-board-lane="new"]', el => el.innerText), /BK-CONFIRM-FIXTURE/);
    await page.reload({ waitUntil: "networkidle0" });
    assert.match(await page.$eval('[data-board-lane="new"]', el => el.innerText), /JC-CONFIRM-FIXTURE/);
    await click("List");
    await page.waitForFunction(() => document.querySelector("tbody")?.innerText.includes("JC-CONFIRM-FIXTURE"));
    await goto("bookings/33333333-3333-4333-8333-333333333333");
    await click("Change Status");
    await (await page.waitForSelector("xpath/.//*[@role='menuitem'][normalize-space(.)='Open Job Card']")).click();
    await page.waitForFunction(() => location.pathname.startsWith("/jobs/"));
    const intake = await page.waitForSelector("xpath/.//button[contains(.,'Start Check-in')]").catch(async error => {
      throw new Error(`${error.message}\n${await page.evaluate(() => document.body.innerText)}\n${errors.join("\n")}`);
    });
    await intake.click();
    await page.waitForFunction(() => document.querySelector('[role="dialog"]')?.innerText.includes("Vehicle Check-In"));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
