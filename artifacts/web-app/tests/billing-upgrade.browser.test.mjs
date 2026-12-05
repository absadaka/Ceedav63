import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";

// Browser-only fixtures: no customer database records or Stripe calls are made.
const profile = await mkdtemp("/tmp/billing-upgrade-ui-");
const browser = spawn("/repl/tools/bin/chromium", [
  "--headless", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0",
  `--user-data-dir=${profile}`, "about:blank",
]);
let socket;
try {
  const endpoint = await new Promise(resolve => browser.stderr.on("data", data => {
    const match = String(data).match(/DevTools listening on (ws:\/\/\S+)/);
    if (match) resolve(match[1]);
  }));
  socket = new WebSocket(endpoint); await once(socket, "open");
  let seq = 0;
  const pending = new Map();
  let intercept = async () => {};
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id) { pending.get(message.id)?.(message); pending.delete(message.id); }
    else if (message.method === "Fetch.requestPaused") {
      intercept(message.params).catch(error => { console.error(error); process.exitCode = 1; });
    }
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, message => message.error ? reject(Error(message.error.message)) : resolve(message.result));
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const page = (method, params) => send(method, params, sessionId);
  const evaluate = async expression => {
    const r = await page("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    assert.ok(!r.exceptionDetails, JSON.stringify(r.exceptionDetails)); return r.result.value;
  };
  const until = async expression => {
    for (let i = 0; i < 200; i++) {
      if (await evaluate(`Boolean(${expression})`)) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error(`Timed out: ${expression}\n${await evaluate("document.body.innerText.slice(0,2500)")}`);
  };
  const select = id => `document.querySelector('[data-testid="${id}"]')`;
  let paid = false, settingsError = false, authError = false, settingsCalls = 0, upgradeRequest, unchangedMode;
  const tenant = {
    id: "billing_fixture", slug: "billing-ui-test", name: "Billing UI fixture",
    plan: "starter", status: "trial", timezone: "Asia/Dubai",
    trial_ends_at: "2026-03-29T00:00:00Z", stripe_customer_id: "cus_fixture",
  };
  intercept = async ({ requestId, request }) => {
    const url = new URL(request.url);
    let responseCode = 200, body = {};
    if (url.hostname === "checkout.stripe.com") {
      return page("Fetch.fulfillRequest", {
        requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "text/html" }],
        body: Buffer.from("<h1>Isolated checkout destination</h1>").toString("base64"),
      });
    }
    if (url.pathname === "/api/settings") {
      settingsCalls++;
      responseCode = authError ? 401 : settingsError ? 503 : 200;
      body = authError ? { error: "Not authenticated. Please sign in." } : settingsError ? { error: "Fixture billing unavailable" } : {
        tenant: { ...tenant, ...(paid ? {
          plan: "professional", stripe_subscription_status: "active", stripe_subscription_id: "sub_fixture",
          // Intentionally stale legacy fields; Stripe status must win.
          stripe_current_period_end: "2027-01-01T00:00:00Z",
        } : {}) }, settings: {}, integrations: {},
      };
    } else if (url.pathname === "/api/plans") {
      body = { plans: [{
        plan_key: "professional", name: "Professional", monthly_price: 99, annual_price: 89,
        stripe_currency: "usd", features: [], description: "", badge: null,
        has_monthly_price: true, has_annual_price: true,
        monthly_job_limit: null,
      }] };
    } else if (url.pathname === "/api/billing/usage") {
      // Upgrade/status must not depend on the unrelated usage endpoint succeeding.
      responseCode = 503; body = { error: "Isolated usage unavailable" };
    } else if (url.pathname === "/api/billing/upgrade") {
      upgradeRequest = JSON.parse(request.postData);
      if (unchangedMode) {
        paid = unchangedMode === "paid";
        body = {
          unchanged: true, plan_active: paid,
          message: paid ? "This plan is already active. Your billing status has been refreshed; no new payment is needed."
            : "This plan is already selected in Stripe, but the subscription is still in its trial. Use Manage billing to review your trial and payment details.",
        };
      } else body = { url: "https://checkout.stripe.com/c/pay/fixture" };
    } else if (url.pathname === "/api/billing/invoices") body = { invoices: [] };
    else if (url.pathname.endsWith("/public")) body = { tenant };
    await page("Fetch.fulfillRequest", {
      requestId, responseCode, responseHeaders: [{ name: "Content-Type", value: "application/json" }],
      body: Buffer.from(JSON.stringify(body)).toString("base64"),
    });
  };
  await page("Page.enable");
  await page("Fetch.enable", { patterns: [{ urlPattern: "*://*/api/*" }, { urlPattern: "https://checkout.stripe.com/*" }] });
  await page("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem('ceeda_session',${JSON.stringify(JSON.stringify({
    sessionToken: "browser_fixture_only", tenantId: tenant.id, tenantSlug: tenant.slug,
    name: "Fixture owner", email: "owner@example.invalid", role: "owner",
  }))});` });
  const base = "http://127.0.0.1:80/settings/billing?tenant=billing-ui-test";
  await page("Page.navigate", { url: base });
  await until(`${select("text-billing-status")}?.textContent==='Trial expired'`);
  assert.equal(await evaluate("document.body.innerText.includes('Trial ends 29 March 2026')"), false);
  await until(`${select("button-upgrade-professional")} && !${select("button-upgrade-professional")}.disabled`);
  await evaluate(`${select("button-upgrade-professional")}.click()`);
  await until("location.hostname==='checkout.stripe.com'");
  assert.deepEqual(upgradeRequest, { plan_key: "professional", interval: "monthly" });

  await page("Page.navigate", { url: `${base}&checkout=success` });
  await until(select("status-upgrade-pending"));
  assert.ok(await evaluate(`${select("text-current-plan")}.textContent.includes('starter')`));
  // Simulate the server's updated state after a paid webhook.
  paid = true;
  await until(`${select("text-current-plan")}?.textContent==='Professional plan'`);
  await until(`${select("text-billing-status")}?.textContent==='Active'`);
  await until(`!${select("status-upgrade-pending")}`);
  assert.equal(await evaluate("document.body.innerText.includes('Trial ends')"), false);
  assert.ok(await evaluate(`${select("text-billing-renewal")}.textContent.includes('Renews on')`));
  assert.equal(await evaluate("new URLSearchParams(location.search).has('checkout')"), false);
  assert.equal(await evaluate("sessionStorage.getItem('ceeda_upgrade_pending:billing-ui-test')"), null);
  await page("Page.navigate", { url: base });
  await until(`${select("text-billing-status")}?.textContent==='Active'`);
  assert.equal(await evaluate(`!!${select("status-upgrade-pending")}`), false);

  settingsError = true;
  // A failed background refresh must not remove the last confirmed plan card.
  await page("Emulation.setFocusEmulationEnabled", { enabled: true });
  await evaluate("document.dispatchEvent(new Event('visibilitychange'))");
  await until(select("warning-billing-refresh"));
  assert.equal(await evaluate(`${select("text-billing-status")}?.textContent`), "Active");
  assert.equal(await evaluate(`!!${select("error-billing-status")}`), false);
  await page("Page.navigate", { url: base });
  await until(select("error-billing-status"));
  assert.equal(await evaluate(`!!${select("text-billing-status")}`), false);
  assert.equal(await evaluate("document.body.innerText.includes('Trial ends')"), false);
  // Authentication failures stop polling and keep the recovery message stable.
  settingsError = false; authError = true;
  await page("Page.navigate", { url: `${base}&checkout=success` });
  await until(select("error-billing-status"));
  assert.ok(await evaluate(`${select("error-billing-status")}.textContent.includes('Sign in again')`));
  const stoppedAt = settingsCalls;
  await new Promise(resolve => setTimeout(resolve, 6500));
  assert.equal(settingsCalls, stoppedAt, "No settings polling or retries after HTTP 401");
  assert.equal(await evaluate(`!!${select("status-upgrade-pending")}`), false);
  assert.ok(await evaluate(`!!${select("error-billing-status")}`));
  for (const mode of ["trial", "paid"]) {
    settingsError = false; authError = false; paid = false; unchangedMode = mode;
    await page("Page.navigate", { url: base });
    await until(`${select("button-upgrade-professional")} && !${select("button-upgrade-professional")}.disabled`);
    await evaluate(`${select("button-upgrade-professional")}.click()`);
    await until(select("notice-upgrade"));
    assert.equal(await evaluate("location.hostname"), "127.0.0.1");
    assert.equal(await evaluate(`!!${select("error-upgrade")}`), false);
    assert.equal(await evaluate(`!!${select("status-upgrade-pending")}`), false);
    assert.equal(await evaluate("sessionStorage.getItem('ceeda_upgrade_pending:billing-ui-test')"), null);
    assert.ok(await evaluate(`${select("notice-upgrade")}.textContent.includes(${JSON.stringify(mode === "paid" ? "already active" : "trial")})`));
    if (mode === "paid") {
      await until(`${select("text-current-plan")}?.textContent==='Professional plan'`);
      await until(`${select("text-billing-status")}?.textContent==='Active'`);
      await page("Page.navigate", { url: base });
      await until(`${select("text-current-plan")}?.textContent==='Professional plan'`);
    } else {
      assert.ok(await evaluate(`${select("text-current-plan")}.textContent.includes('starter')`));
    }
  }
  console.log("PASS billing browser: expired trial, Upgrade → hosted checkout, untrusted redirect, server-confirmed Professional/Active, renewal, reload and explicit load failure.");
} finally {
  socket?.close(); browser.kill("SIGTERM");
  await new Promise(resolve => setTimeout(resolve, 300));
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
