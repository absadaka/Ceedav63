import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const lighthouseRequire = createRequire(require.resolve("lighthouse/package.json"));
const { default: puppeteer } = await import(lighthouseRequire.resolve("puppeteer-core"));

// Fictional browser-only responses, never authenticated against or written to a database.
test("Express naming and amber cards cover board, sheet, list and technician mixed history", { timeout: 90_000 }, async () => {
  const browser = await puppeteer.launch({
    executablePath: "/repl/tools/bin/chromium",
    headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  try {
    for (const role of ["owner", "technician"]) {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.setViewport({ width: 1440, height: 1000 });
      await page.evaluateOnNewDocument(role => {
        localStorage.setItem("ceeda_session", JSON.stringify({
          sessionToken: "fictional-browser-session", tenantId: "fixture", tenantSlug: "demo-workshop",
          name: "Appearance tester", email: "appearance@example.invalid", role,
        }));
        window.fetch = async input => {
          const url = new URL(typeof input === "string" ? input : input.url, location.origin);
          const express = Array.from({ length: 6 }, (_, i) => ({
            id: `express-${i}`, ref: `EJ-FIXTURE-${i}`, type: "express_job", status: "waiting",
            priority: i === 0 ? "urgent" : "normal", client_name: "Fictional customer",
            make: "Toyota", model: "Camry", plate_number: "TEST-001",
            created_at: "2026-12-01T10:00:00Z", technician_stage: "on_hold",
          }));
          const standard = { ...express[0], id: "standard", ref: "JC-FIXTURE", type: "service_job", status: "on_hold" };
          let body = { data: [], items: [], total: 0, unread: 0 };
          if (url.pathname === "/api/jobs/kanban") {
            const isExpress = url.searchParams.get("type") === "express_job";
            body = Object.fromEntries(["new", "waiting", "on_hold", "qc", "in_progress", "waiting_parts", "completed", "invoiced", "paid", "delivered", "cancelled"]
              .map(key => [key, key === "waiting" ? (isExpress ? express : [standard]) : []]));
          } else if (url.pathname === "/api/jobs") {
            const rows = url.searchParams.get("view") === "history" ? [express[0], standard]
              : url.searchParams.get("type") === "express_job" ? express : [standard];
            body = { data: rows, total: rows.length };
          }
          return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
        };
      }, role);
      const go = path => page.goto(`http://localhost:80${path}?tenant=demo-workshop`, { waitUntil: "networkidle0" });
      const click = text => page.evaluate(text => {
        const element = [...document.querySelectorAll("button")].find(node => node.textContent.trim() === text);
        if (!element) throw Error(`Missing button: ${text}`);
        element.click();
      }, text);
      const amberCards = () => page.$$eval('main [class*="border-amber-300"]', cards => cards.length);
      await go("/express-jobs");
      assert.equal(await page.$eval("h1", node => node.textContent), "Express");
      assert.equal(await page.$$eval("aside a", links => links.filter(a => a.textContent.trim() === "Express").length), 1);
      if (role === "owner") {
        assert.equal(await amberCards(), 5);
        assert.deepEqual(await page.$$eval("[data-board-lane]", nodes => nodes.map(n => n.dataset.boardLane)), ["waiting", "on_hold", "completed", "invoiced"]);
        await click("+1 more");
        await page.waitForSelector('[role="dialog"]');
        assert.equal(await page.$$eval('[role="dialog"] [class*="border-amber-300"]', cards => cards.length), 6);
        await page.keyboard.press("Escape");
        await page.waitForSelector('[role="dialog"]', { hidden: true });
        await click("List");
        await page.waitForSelector('tbody tr[class*="bg-amber-50"]');
        assert.equal(await page.$$eval('tbody tr[class*="bg-amber-50"]', rows => rows.length), 6);
        await click("Board");
        await click("New Express");
        await page.waitForSelector('[role="dialog"]');
        assert.equal(await page.$eval('[role="dialog"] h2', node => node.textContent), "New Express");
        await page.keyboard.press("Escape");
        await page.waitForSelector('[role="dialog"]', { hidden: true });
      } else {
        assert.equal(await amberCards(), 6);
        await click("Completed history");
        await page.waitForFunction(() => document.body.innerText.includes("JC-FIXTURE"));
        assert.equal(await amberCards(), 1);
        assert.ok(await page.$eval('a[href*="/jobs/standard"]', el => !el.className.includes("amber")));
      }
      // Scoped dark styles remain present; content stays readable on small screens.
      await page.evaluate(() => document.documentElement.classList.add("dark"));
      assert.ok(await page.$('[class*="dark:bg-amber-950"]'));
      await page.setViewport({ width: 390, height: 844 });
      assert.equal(await page.$eval("h1", node => node.textContent), "Express");
      await go("/jobs");
      assert.equal(await page.$eval("h1", node => node.textContent), "Job Cards");
      assert.equal(await amberCards(), 0);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
