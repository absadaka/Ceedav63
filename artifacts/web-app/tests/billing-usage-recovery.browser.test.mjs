import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";

const fixture = JSON.parse(process.env.USAGE_BROWSER_FIXTURE);
const profile = await mkdtemp("/tmp/usage-billing-ui-");
const browser = spawn("/repl/tools/bin/chromium", ["--headless", "--no-sandbox",
  "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"]);
let socket, outage = false;
const requests = [], browserErrors = [];
try {
  const endpoint = await new Promise(resolve => browser.stderr.on("data", d => {
    const match = String(d).match(/DevTools listening on (ws:\/\/\S+)/);
    if (match) resolve(match[1]);
  }));
  socket = new WebSocket(endpoint); await once(socket, "open");
  let seq = 0;
  const pending = new Map();
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, m => m.error ? reject(Error(m.error.message)) : resolve(m.result));
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
  socket.onmessage = async e => {
    const m = JSON.parse(e.data);
    if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); return; }
    if (m.method === "Runtime.exceptionThrown") browserErrors.push(m.params.exceptionDetails.text);
    if (m.method !== "Fetch.requestPaused") return;
    const { requestId, request } = m.params;
    const path = new URL(request.url).pathname;
    let payload, status = 200;
    if (outage && path === "/api/billing/usage") {
      payload = { error: "Fixture usage outage" }; status = 503;
    } else if (outage && path === "/api/plans") {
      payload = { plans: ["starter", "professional"].map(plan_key => ({
        plan_key, name: plan_key === "starter" ? "Starter" : "Professional",
        monthly_price: plan_key === "starter" ? 50 : 170, annual_price: null,
        description: "Browser fixture only", features: [], badge: null,
        stripe_currency: "usd", has_monthly_price: true, has_annual_price: false,
      })) };
    } else if (request.method === "POST" && path.startsWith("/api/billing/")) {
      requests.push({ path, body: JSON.parse(request.postData || "{}") });
      payload = { error: "Fixture: no Stripe call was made." }; status = 502;
    }
    if (payload) await send("Fetch.fulfillRequest", {
      requestId, responseCode: status,
      responseHeaders: [{ name: "Content-Type", value: "application/json" }],
      body: Buffer.from(JSON.stringify(payload)).toString("base64"),
    }, m.sessionId);
    else await send("Fetch.continueRequest", { requestId }, m.sessionId);
  };
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const page = (method, params) => send(method, params, sessionId);
  const evaluate = async expression => {
    const r = await page("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    assert.ok(!r.exceptionDetails, r.exceptionDetails?.text);
    return r.result.value;
  };
  const until = async expression => {
    for (let i = 0; i < 200; i++) {
      if (await evaluate(`Boolean(${expression})`)) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error(`Timed out: ${expression}\n${await evaluate("document.body.innerText.slice(-1800)")}`);
  };
  const button = text => `[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)})`;
  const click = async text => {
    await until(`${button(text)} && !(${button(text)}).disabled`);
    await evaluate(`(${button(text)}).click()`);
  };
  const waitRequests = async count => {
    for (let i = 0; i < 100; i++) {
      if (requests.length >= count) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error(`Expected ${count} billing requests, received ${JSON.stringify(requests)}`);
  };
  await page("Page.enable");
  await page("Runtime.enable");
  await page("Fetch.enable", { patterns: [{ urlPattern: "*/api/*" }] });
  await page("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
  await page("Page.addScriptToEvaluateOnNewDocument", {
    source: `localStorage.setItem('ceeda_session', ${JSON.stringify(JSON.stringify(fixture))});`,
  });
  const url = `http://127.0.0.1:80/settings/billing?tenant=${fixture.tenantSlug}`;
  await page("Page.navigate", { url });
  await until(`document.querySelector('[data-testid="text-usage-count"]')?.textContent.includes('0')`);
  // The normal API path above was real; the outage below is deliberately mocked.
  outage = true;
  await page("Page.reload", { ignoreCache: true });
  await until(`document.querySelector('[data-testid="error-job-usage"]')?.textContent.includes('Usage unavailable')`);
  await until(`${button("Subscribe")} && !(${button("Subscribe")}).disabled`);
  await click("Subscribe");
  await waitRequests(1);
  await until(`document.querySelector('[data-testid="error-billing-action"]')?.textContent.includes('Fixture: no Stripe call was made.')`);
  await until(`${button("Subscribe")} && !(${button("Subscribe")}).disabled`);
  assert.ok(requests.some(r => r.path === "/api/billing/checkout" && r.body.plan_key === "starter"));
  await click("Add card");
  await waitRequests(2);
  await until(`${button("Add card")} && !(${button("Add card")}).disabled`);
  assert.ok(requests.some(r => r.path === "/api/billing/portal" && r.body.action === "payment_method_update"));
  await click("Manage billing");
  await waitRequests(3);
  await until(`${button("Manage billing")} && !(${button("Manage billing")}).disabled`);
  assert.ok(requests.filter(r => r.path === "/api/billing/portal").length === 2);
  assert.equal(await evaluate(`document.body.innerText.includes('Failed query:')`), false);
  assert.deepEqual(browserErrors, []);
  const image = await page("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  await writeFile("/tmp/ceeda-billing-usage-recovery.png", Buffer.from(image.data, "base64"));
  console.log("PASS real-browser Billing: real new-tenant usage=0; mocked usage outage leaves Subscribe, Add card, Manage billing usable; correct POSTs; no exceptions. Hosted Stripe checkout NOT tested.");
} finally {
  socket?.close(); browser.kill("SIGTERM");
  await once(browser, "exit").catch(() => {});
  await rm(profile, { recursive: true, force: true });
}
