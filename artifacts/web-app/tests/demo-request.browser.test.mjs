import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";

// Run against the web-app workflow. API and analytics are intercepted so this
// regression check never creates a real sales lead or sends test conversions.
test("demo requests keep failures editable and capture one conversion only after success", { timeout: 60000 }, async () => {
  const profile = await mkdtemp("/tmp/demo-request-");
  const browser = spawn("/repl/tools/bin/chromium", [
    "--headless", "--no-sandbox", "--disable-dev-shm-usage",
    "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
  ]);
  let socket;
  try {
    const endpoint = await new Promise(resolve => browser.stderr.on("data", chunk => {
      const match = String(chunk).match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) resolve(match[1]);
    }));
    socket = new WebSocket(endpoint);
    await once(socket, "open");
    let sequence = 0;
    const pending = new Map();
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
    socket.onmessage = async event => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const callback = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) callback.reject(new Error(JSON.stringify(message.error)));
        else callback.resolve(message.result);
      } else if (message.method === "Fetch.requestPaused") {
        await send("Fetch.fulfillRequest", {
          requestId: message.params.requestId, responseCode: 200,
          responseHeaders: [{ name: "Content-Type", value: "text/javascript" }],
          body: Buffer.from(`export function trackEvent(event, properties) {
            (window.__demoEvents ||= []).push({ event, properties });
          }
          export function identifyUser() {}
          export function resetAnalytics() {}`).toString("base64"),
        }, message.sessionId);
      }
    };
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const page = (method, params) => send(method, params, sessionId);
    const evaluate = async expression => {
      const result = await page("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
      return result.result.value;
    };
    const until = async expression => {
      for (let i = 0; i < 150; i++) {
        if (await evaluate(`Boolean(${expression})`)) return;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      const state = await evaluate(`({
        alerts: Array.from(document.querySelectorAll('[role=alert]')).map(e => e.textContent),
        invalid: Array.from(document.querySelectorAll('input:invalid')).map(e => e.id),
        requests: window.__demoBodies,
        button: document.querySelector('[data-testid=button-submit-demo]')?.textContent
      })`);
      throw new Error(`Timed out: ${expression}; ${JSON.stringify(state)}`);
    };
    await page("Page.enable");
    await page("Fetch.enable", { patterns: [{ urlPattern: "*/src/lib/analytics.ts*" }] });
    await page("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
      const original = window.fetch.bind(window);
      window.__demoBodies = [];
      window.fetch = async (input, options) => {
        const url = String(typeof input === "string" ? input : input.url || input);
        if (url.includes("/api/demo-requests") && options?.method?.toUpperCase() === "POST") {
          const body = JSON.parse(options.body);
          window.__demoBodies.push(body);
          const success = window.__demoBodies.length > 1;
          return new Response(JSON.stringify(success
            ? { id: "11111111-1111-4111-8111-111111111111", status: "requested", preferredAt: body.preferredAt }
            : { error: "Temporary failure" }), {
              status: success ? 201 : 503, headers: { "Content-Type": "application/json" }
            });
        }
        return original(input, options);
      };
    })()` });
    await page("Page.navigate", { url: "http://localhost:80/demo" });
    await until(`document.querySelector('[data-testid=input-demo-name]') &&
      Object.keys(document.querySelector('[data-testid=input-demo-name]')).some(key => key.startsWith('__reactProps$'))`);
    await evaluate(`(() => {
      const set = (id, value) => {
        const input = document.getElementById(id);
        const prototype = input.tagName === "SELECT" ? HTMLSelectElement.prototype
          : input.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, "value").set.call(input, value);
        input.dispatchEvent(new Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
      };
      set("demo-name", "Demo Tester");
      set("demo-email", "demo@example.com");
      set("demo-phone", "+971501234567");
      set("demo-workshop", "Demo Workshop");
      set("demo-teamSize", "4-10");
      set("demo-notes", "Please show invoicing.");
      document.querySelector('[data-testid^=button-demo-time-]').click();
      document.getElementById("demo-consent").click();
    })()`);
    await evaluate("document.querySelector('[data-testid=button-submit-demo]').click()");
    await until("document.querySelector('[data-testid=status-demo-error]')");
    assert.equal(await evaluate("(window.__demoEvents || []).filter(e => e.event === 'demo_requested').length"), 0);
    assert.equal(await evaluate("document.getElementById('demo-email').value"), "demo@example.com");
    await evaluate("document.querySelector('[data-testid=button-submit-demo]').click()");
    await until("document.querySelector('[data-testid=status-demo-requested]')");
    const events = await evaluate("(window.__demoEvents || []).filter(e => e.event === 'demo_requested')");
    assert.deepEqual(events, [{
      event: "demo_requested",
      properties: { request_id: "11111111-1111-4111-8111-111111111111", team_size: "4-10" },
    }]);
    const bodies = await evaluate("window.__demoBodies");
    assert.equal(bodies.length, 2);
    assert.equal(bodies[1].notes, "Please show invoicing.");
    assert.equal(bodies[1].teamSize, "4-10");
    assert.equal(await evaluate("document.body.textContent.includes('not yet confirmed')"), true);
  } finally {
    socket?.close();
    browser.kill();
    await once(browser, "exit").catch(() => {});
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
