import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const tools = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(tools.resolve("puppeteer-core"));

test("bookings appear under New after creation/reload, search/list work, check-in replaces the booking and opens intake", { timeout: 90_000 }, async () => {
  const browser = await puppeteer.launch({ executablePath: "/repl/tools/bin/chromium", headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const page = await browser.newPage(), errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.setViewport({ width: 1360, height: 950 });
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem("ceeda_session", JSON.stringify({ sessionToken: "fictional", tenantId: "fixture",
        tenantSlug: "demo-workshop", role: "owner", name: "Board tester", email: "board@example.invalid" }));
      const bookingId = "33333333-3333-4333-8333-333333333333", jobId = "11111111-1111-4111-8111-111111111111";
      const booking = { id: bookingId, ref: "BK-NEW-FIXTURE", booking_type: "service_job", status: "pending",
        scheduled_at: "2026-12-02T09:00:00Z", created_at: "2026-12-02T08:00:00Z", client_name: "Test Customer",
        plate_number: "TEST-123", vehicle_make: "Toyota", vehicle_model: "Camry", notes: "Check brakes" };
      const job = { id: jobId, ref: "JC-NEW-FIXTURE", type: "service_job", status: "new", priority: "normal",
        client_name: booking.client_name, plate_number: booking.plate_number, make: "Toyota", model: "Camry",
        created_at: booking.created_at, bay: null, technician_id: null, customer_concern: booking.notes };
      window.__failCheckIn = false; window.__bookingRequests = 0;
      window.fetch = async (input, init) => {
        const url = new URL(typeof input === "string" ? input : input.url, location.origin);
        let result = { data: [], rows: [], items: [], total: 0, unread: 0 }, status = 200;
        if (url.pathname === "/api/bookings") {
          window.__bookingRequests++;
          if (init?.method === "POST") {
            localStorage.setItem("fixtureBookingCreated", "yes"); result = { booking }; status = 201;
          } else result = { rows: localStorage.fixtureBookingCreated && !localStorage.fixtureCheckedIn ? [booking] : [],
            total: localStorage.fixtureBookingCreated && !localStorage.fixtureCheckedIn ? 1 : 0 };
        } else if (url.pathname === `/api/bookings/${bookingId}/status`) {
          if (window.__failCheckIn) { result = { error: "Fixture check-in failed" }; status = 409; }
          else { localStorage.setItem("fixtureCheckedIn", "yes"); result = { booking: { ...booking, status: "checked_in" }, job }; }
        } else if (url.pathname === "/api/jobs/kanban") result = {
          new: localStorage.fixtureCheckedIn ? [job] : [], waiting: [], on_hold: [], qc: [], in_progress: [],
          waiting_parts: [], completed: [], invoiced: [], paid: [], delivered: [],
        };
        else if (url.pathname === "/api/clients") result = { data: [{ id: "client", name: "Test Customer" }] };
        else if (url.pathname === "/api/vehicles") result = { rows: [{ id: "vehicle", plate: "TEST-123", make: "Toyota", model: "Camry" }] };
        else if (url.pathname === `/api/jobs/${jobId}/check-in`) result = { record: null };
        else if (url.pathname === `/api/jobs/${jobId}`) result = { job };
        return new Response(JSON.stringify(result), { status, headers: { "Content-Type": "application/json" } });
      };
    });
    const goto = () => page.goto("http://localhost:80/jobs?tenant=demo-workshop", { waitUntil: "networkidle0" });
    const click = async text => (await page.waitForSelector(`xpath/.//button[normalize-space(.)='${text}']`)).click();
    await goto();
    await click("New Booking");
    await (await page.waitForSelector("xpath/.//*[@role='dialog']//button[contains(.,'Full service with quotation')]")).click();
    await (await page.waitForSelector("xpath/.//*[@role='dialog']//button[@role='combobox'][contains(.,'Search customer')]")).click();
    await (await page.waitForSelector("xpath/.//*[@role='option'][contains(.,'Test Customer')]")).click();
    await page.waitForFunction(() => !document.querySelector('[role="option"]'));
    await page.$eval('button[role="combobox"]', el => el.blur());
    await (await page.waitForSelector("xpath/.//*[@role='dialog']//button[@role='combobox'][contains(.,'Search vehicle')]")).evaluate(el => el.click());
    await (await page.waitForSelector("xpath/.//*[@role='option'][contains(.,'TEST-123')]")).click();
    await click("Create booking");
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
    await page.waitForFunction(() => document.querySelector('[data-board-lane="new"]')?.innerText.includes("BK-NEW-FIXTURE"));
    await goto();
    await page.waitForFunction(() => document.querySelector('[data-board-lane="new"]')?.innerText.includes("BK-NEW-FIXTURE"));
    await page.type('input[placeholder="Search job cards…"]', "no-match");
    await page.waitForFunction(() => !document.querySelector('[data-board-lane="new"]')?.innerText.includes("BK-NEW-FIXTURE"));
    await page.$eval('input[placeholder="Search job cards…"]', el => el.focus());
    await page.keyboard.down("Control"); await page.keyboard.press("A"); await page.keyboard.up("Control"); await page.keyboard.type("TEST-123");
    await page.waitForFunction(() => document.querySelector('[data-board-lane="new"]')?.innerText.includes("BK-NEW-FIXTURE"));
    await click("List");
    await page.waitForFunction(() => document.querySelector("tbody")?.innerText.includes("BK-NEW-FIXTURE"));
    assert.match(await page.$eval("tbody", el => el.innerText), /Check in/);
    await click("Board");
    await page.evaluate(() => { window.__failCheckIn = true; });
    await click("Check in");
    await page.waitForFunction(() => document.body.innerText.includes("Fixture check-in failed"));
    assert.match(await page.$eval('[data-board-lane="new"]', el => el.innerText), /BK-NEW-FIXTURE/);
    await page.evaluate(() => { window.__failCheckIn = false; });
    // Expanded New lane offers the same check-in action.
    await page.$eval('[data-board-lane="new"] > div button', el => el.click());
    await page.waitForSelector('[role="dialog"]');
    await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
    await (await page.waitForSelector("xpath/.//*[@role='dialog']//button[normalize-space(.)='Check in']")).click();
    await page.waitForFunction(() => document.querySelector('[role="dialog"]')?.innerText.includes("Vehicle Check-In"));
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
    await page.waitForFunction(() => document.querySelector('[data-board-lane="new"]')?.innerText.includes("JC-NEW-FIXTURE"));
    assert.doesNotMatch(await page.$eval('[data-board-lane="new"]', el => el.innerText), /BK-NEW-FIXTURE/);
    await goto();
    assert.doesNotMatch(await page.$eval('[data-board-lane="new"]', el => el.innerText), /BK-NEW-FIXTURE/);
    await page.setViewport({ width: 390, height: 844 });
    assert.ok(await page.$('[data-board-lane="new"]'));
    await page.goto("http://localhost:80/express-jobs?tenant=demo-workshop", { waitUntil: "networkidle0" });
    assert.equal(await page.evaluate(() => window.__bookingRequests), 0, "Express does not load pending bookings");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
