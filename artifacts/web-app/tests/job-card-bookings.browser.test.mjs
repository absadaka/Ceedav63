import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const lr = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(lr.resolve("puppeteer-core"));

test("Job Cards shows new bookings and offers confirm, cancel and explicit check-in", { timeout: 90000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem("ceeda_session", JSON.stringify({ sessionToken: "fictional", tenantId: "fixture", tenantSlug: "demo-workshop", role: "owner", name: "Tester", email: "test@example.invalid" }));
      window.changes = [];
      window.bookingStatus = sessionStorage.getItem("fixture-booking-status") || "pending";
      window.fetch = async (input, init) => {
        const url = new URL(typeof input === "string" ? input : input.url, location.origin);
        const booking = { id: "booking-fixture", ref: "BK-NEW-FIXTURE", booking_type: "service_job", status: window.bookingStatus, client_name: "Booking Customer", plate_number: "BOOK-123", scheduled_at: "2026-12-02T09:00:00Z" };
        let result = { data: [], rows: [], items: [], unread: 0, total: 0 };
        if (url.pathname === "/api/jobs/kanban") result = Object.fromEntries(["new", "waiting", "on_hold", "qc", "in_progress", "waiting_parts", "completed", "invoiced", "paid", "delivered"].map(key => [key, []]));
        else if (url.pathname === "/api/bookings") {
          const rows = url.searchParams.get("status") === window.bookingStatus ? [booking, { ...booking, id: "express", ref: "EXPRESS-BOOKING", booking_type: "express_job" }, { ...booking, id: "deleted", ref: "DELETED-BOOKING", deleted_at: "2026-12-01" }] : [];
          result = { rows, total: rows.length };
        } else if (url.pathname === "/api/bookings/booking-fixture/status") {
          const { status } = JSON.parse(init.body);
          window.changes.push(status);
          window.bookingStatus = status;
          sessionStorage.setItem("fixture-booking-status", status);
          result = { booking: { ...booking, status }, job: { id: "job-fixture", type: "service_job", status: "new" } };
        } else if (url.pathname === "/api/jobs/job-fixture") result = { job: { id: "job-fixture", type: "service_job", status: "new" } };
        else if (url.pathname === "/api/jobs/job-fixture/check-in") result = { record: null };
        return new Response(JSON.stringify(result), { headers: { "Content-Type": "application/json" } });
      };
    });
    await page.goto("http://localhost:80/jobs?tenant=demo-workshop", { waitUntil: "networkidle0" });
    await page.waitForSelector('[data-booking-id="booking-fixture"]');
    assert.deepEqual(await page.evaluate(() => window.changes), [], "Creating/displaying a booking never checks it in");
    assert.equal(await page.$('[data-booking-id="express"]'), null);
    assert.equal(await page.$('[data-booking-id="deleted"]'), null);
    const click = label => page.evaluate(label => [...document.querySelectorAll('[data-booking-id="booking-fixture"] button')].find(b => b.textContent === label).click(), label);
    await click("Confirmed");
    await page.waitForFunction(() => [...document.querySelectorAll('[data-booking-id="booking-fixture"] button')].find(b => b.textContent === "Confirmed")?.disabled && window.changes.length === 1 && document.querySelector('[data-booking-id="booking-fixture"] span')?.textContent === "Confirmed");
    assert.deepEqual(await page.evaluate(() => window.changes), ["confirmed"]);
    assert.equal(await page.$('[role="dialog"]'), null, "Confirmation does not open intake");
    // A reload keeps the confirmed booking visible.
    await page.reload({ waitUntil: "networkidle0" });
    await page.waitForSelector('[data-booking-id="booking-fixture"]');
    assert.equal(await page.$eval('[data-booking-id="booking-fixture"] span', el => el.textContent), "Confirmed");
    page.once("dialog", dialog => dialog.accept());
    await click("Cancelled");
    await page.waitForFunction(() => window.changes.includes("cancelled"));
    await page.waitForFunction(() => !document.querySelector('[data-booking-id="booking-fixture"]'));
    await page.evaluate(() => sessionStorage.removeItem("fixture-booking-status"));
    await page.reload({ waitUntil: "networkidle0" });
    await page.waitForSelector('[data-booking-id="booking-fixture"]');
    await click("Check-in");
    await page.waitForFunction(() => document.querySelector('[role="dialog"]')?.innerText.includes("Vehicle Check-In"));
    assert.deepEqual(await page.evaluate(() => window.changes), ["checked_in"]);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
