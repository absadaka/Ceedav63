import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { once } from "node:events";

// Fictional responses in this browser only; no database writes or session bypass.
test("job cards renders board/list and distinguishes API failures from empty jobs", { timeout: 60_000 }, async () => {
  const profile = await mkdtemp("/tmp/ceeda-jobs-page-");
  const browser = spawn("/repl/tools/bin/chromium", ["--headless", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  let socket;
  try {
    const endpoint = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Chromium startup timeout")), 10_000);
      browser.once("error", reject);
      browser.stderr.on("data", chunk => {
        const match = String(chunk).match(/DevTools listening on (ws:\/\/\S+)/);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
    });
    socket = new WebSocket(endpoint); await once(socket, "open");
    let sequence = 0;
    const pending = new Map(), errors = [];
    socket.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const request = pending.get(message.id); pending.delete(message.id);
        message.error ? request.reject(new Error(message.error.message)) : request.resolve(message.result);
      } else if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
      else if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
        for (const argument of message.params.args) {
          const text = argument.description || argument.value || "";
          if (/Invalid hook call|application view failed|TypeError|ReferenceError/.test(text)) errors.push(text);
        }
      }
    };
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++sequence; pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
    const fixture = {
      id: "fictional-job", ref: "JC-BROWSER-0001", status: "waiting", priority: "normal", type: "service_job",
      client_name: "Fictional Customer", make: "Toyota", model: "Camry", plate_number: "TEST-001",
      created_at: "2026-10-25T10:00:00Z", technician_name: null, advisor_name: null,
    };
    for (const scenario of ["populated", "empty", "unauthorized", "unavailable", "malformed"]) {
      const { targetId } = await send("Target.createTarget", { url: "about:blank" });
      try {
        const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
        const page = (method, params) => send(method, params, sessionId);
        const evaluate = async expression => {
          const response = await page("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
          assert.ok(!response.exceptionDetails, response.exceptionDetails?.text);
          return response.result.value;
        };
        const until = async condition => {
          const deadline = Date.now() + 10_000;
          while (Date.now() < deadline) { if (await evaluate(`Boolean(document.body) && (${condition})`)) return; await new Promise(r => setTimeout(r, 100)); }
          assert.fail(`${scenario}: condition failed: ${condition}\n${await evaluate("document.body.innerText.slice(-1200)")}`);
        };
        await page("Runtime.enable"); await page("Page.enable");
        await page("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
          const original = window.fetch.bind(window), job = ${JSON.stringify(fixture)}, scenario = ${JSON.stringify(scenario)};
          window.__jobsFixtureRecovered = false;
          window.fetch = async (input, options) => {
            const url = new URL(typeof input === 'string' ? input : input.url || String(input), location.origin);
            if (url.pathname === '/api/jobs/kanban' || url.pathname === '/api/jobs') {
              let status = 200, body;
              if (scenario === 'unauthorized') { status = 401; body = { error: 'Not authenticated' }; }
              else if (scenario === 'unavailable' && !window.__jobsFixtureRecovered) { status = 503; body = { error: 'Temporarily unavailable' }; }
              else if (scenario === 'malformed') body = { unexpected: true };
              else if (url.pathname.endsWith('/kanban')) {
                body = Object.fromEntries(['new','waiting','on_hold','qc','in_progress','waiting_parts','completed','invoiced','paid','delivered'].map(k => [k, scenario === 'empty' ? [] : k === 'waiting' ? [job] : ['completed','delivered'].includes(k) ? [{...job,id:'fictional-'+k,ref:'JC-'+k,status:k}] : []]));
              } else body = { data: scenario === 'empty' ? [] : [job], total: scenario === 'empty' ? 0 : 1 };
              return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
            }
            return original(input, options);
          };
        })()` });
        errors.length = 0;
        await page("Page.navigate", { url: "http://localhost:80/jobs" });
        if (scenario === "populated") {
          await until("document.body.innerText.includes('JC-BROWSER-0001')");
          assert.equal(await evaluate("document.querySelectorAll('[data-board-lane]').length"), 4);
          assert.equal(await evaluate("!!document.querySelector('[data-board-lane=\"delivered\"]')"), false);
          assert.ok(await evaluate("document.querySelector('[data-board-lane=\"completed\"]').innerText.includes('JC-completed') && document.querySelector('[data-board-lane=\"completed\"]').innerText.includes('JC-delivered')"));
          await evaluate("[...document.querySelectorAll('button')].find(e=>e.textContent==='List').click()");
          await until("!!document.querySelector('tbody') && document.querySelector('tbody').innerText.includes('JC-BROWSER-0001')");
          await evaluate("[...document.querySelectorAll('button')].find(e=>e.textContent==='Board').click()");
          await until("document.body.innerText.includes('CHECKED-IN') && document.body.innerText.includes('JC-BROWSER-0001')");
        } else if (scenario === "empty") {
          await until("document.body.innerText.includes('No job cards')");
        } else {
          const text = scenario === "unauthorized" ? "Sign in to view job cards" : "Job cards couldn’t be loaded";
          await until(`document.body.innerText.includes(${JSON.stringify(text)})`);
          assert.equal(await evaluate("document.body.innerText.includes('No job cards')"), false);
          if (scenario === "unauthorized") {
            assert.ok(await evaluate("!!document.querySelector('a[href=\"/demo-workshop/login\"]')"));
          } else if (scenario === "unavailable") {
            await evaluate("window.__jobsFixtureRecovered=true; [...document.querySelectorAll('button')].find(e=>e.textContent==='Retry').click()");
            await until("document.body.innerText.includes('JC-BROWSER-0001')");
          }
        }
        assert.equal(await evaluate("document.body.innerText.includes('This page couldn’t be loaded')"), false);
        assert.equal(errors.length, 0, errors.join("\n"));
      } finally { await send("Target.closeTarget", { targetId }); }
    }
  } finally {
    socket?.close();
    const stopped = once(browser, "exit"); browser.kill(); await stopped;
    await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});
