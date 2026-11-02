import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { once } from "node:events";

// Only localhost and newly created fictional customers with NO contact details.
// This test cannot contact an email or WhatsApp provider.
test("selected document channels, persistent history and Share dialog", {
  skip: process.env.RUN_DOCUMENT_SEND_E2E !== "1", timeout: 120000,
}, async () => {
  const origin = "http://localhost:80";
  const login = await fetch(`${origin}/api/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "owner@preview.invalid", password: "PreviewOnly!2026", tenantSlug: "demo-workshop" }),
  });
  assert.equal(login.status, 200);
  const auth = await login.json();
  const api = async (path, method = "GET", body) => {
    const response = await fetch(`${origin}/api/${path}?tenant=demo-workshop`, {
      method, headers: { "Content-Type": "application/json", "x-session-token": auth.sessionToken },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, data: await response.json() };
  };
  const profile = await mkdtemp("/tmp/document-share-browser-");
  let customer, invoice, quotation, browser, socket;
  try {
    const created = await api("clients", "POST", { name: "Fictional document messaging regression" });
    assert.equal(created.status, 201); customer = created.data;
    assert.equal(customer.email, null); assert.equal(customer.phone, null); assert.equal(customer.whatsapp, null);
    const inv = await api("invoices", "POST", { client_id: customer.id, tax_rate: "0" });
    assert.equal(inv.status, 201, JSON.stringify(inv.data)); invoice = inv.data.invoice;
    const quote = await api("quotations", "POST", { client_id: customer.id, tax_rate: "0" });
    assert.equal(quote.status, 201, JSON.stringify(quote.data)); quotation = quote.data.quotation;
    for (const [resource, doc, key] of [["invoices", invoice, "invoice"], ["quotations", quotation, "quotation"]]) {
      const path = `${resource}/${doc.id}`;
      for (const body of [{}, { channels: [] }, { channels: ["sms"] }, { channels: { email: true } }]) {
        assert.equal((await api(`${path}/send`, "POST", body)).status, 400);
      }
      assert.deepEqual((await api(`${path}/sent-history`)).data, []);
      const email = await api(`${path}/send`, "POST", { channels: ["email"] });
      assert.equal(email.status, 200, JSON.stringify(email.data));
      assert.equal(email.data.results.length, 1);
      assert.equal(email.data.results[0].channel, "email");
      assert.equal(email.data.results[0].error, "Customer has no email address");
      assert.equal((await api(path)).data[key].status, "draft", "Failed sends must not mark a draft sent");
      const both = await api(`${path}/send`, "POST", { channels: ["whatsapp", "email"] });
      assert.equal(both.status, 200, JSON.stringify(both.data));
      assert.deepEqual(both.data.results.map(result => result.channel), ["whatsapp", "email"]);
      const history = await api(`${path}/sent-history`);
      assert.equal(history.data.length, 3);
      for (const row of history.data) {
        assert.equal(row.document_id, doc.id); assert.equal(row.document_type, key);
        assert.equal(row.status, "failed"); assert.ok(row.created_at); assert.ok(row.error);
        assert.equal(row.provider_id, null); assert.equal(row.recipient, null);
      }
      const anonymous = await fetch(`${origin}/api/${path}/sent-history?tenant=demo-workshop`);
      assert.equal(anonymous.status, 401, "History must require authentication");
    }

    browser = spawn("/repl/tools/bin/chromium", ["--headless", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
    const endpoint = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Chromium startup timeout")), 10000);
      browser.once("error", reject);
      browser.stderr.on("data", data => {
        const match = String(data).match(/DevTools listening on (ws:\/\/\S+)/);
        if (match) { clearTimeout(timeout); resolve(match[1]); }
      });
    });
    socket = new WebSocket(endpoint); await once(socket, "open");
    let counter = 0;
    const requests = new Map();
    socket.onmessage = event => {
      const message = JSON.parse(event.data);
      if (!message.id) return;
      const request = requests.get(message.id); requests.delete(message.id);
      message.error ? request.reject(new Error(message.error.message)) : request.resolve(message.result);
    };
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++counter; requests.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const page = (method, params) => send(method, params, sessionId);
    const evaluate = async expression => {
      const result = await page("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
      return result.result.value;
    };
    const until = async expression => {
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        if (await evaluate(expression)) return;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.fail(`Browser condition failed: ${expression}`);
    };
    await page("Page.enable");
    const session = { ...auth.user, sessionToken: auth.sessionToken, tenantSlug: auth.tenant.slug, tenantName: auth.tenant.name };
    await page("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem('ceeda_session',${JSON.stringify(JSON.stringify(session))});localStorage.setItem('ceeda_session_token',${JSON.stringify(auth.sessionToken)});localStorage.setItem('ceeda_last_tenant','demo-workshop');` });
    for (const [resource, doc] of [["invoices", invoice], ["quotations", quotation]]) {
      await page("Page.navigate", { url: `${origin}/${resource}/${doc.id}` });
      await until(`document.body.innerText.includes(${JSON.stringify(doc.ref)}) && document.body.innerText.includes('Customer has no email address')`);
      await evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Share').click()`);
      await until(`!!document.querySelector('[role=dialog] input[type=checkbox]')`);
      assert.equal(await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find(button=>button.textContent==='Send').disabled`), true);
      await evaluate(`document.querySelectorAll('[role=dialog] input[type=checkbox]')[1].click()`);
      await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find(button=>button.textContent==='Send').click()`);
      await until(`document.body.innerText.includes('Email failed: Customer has no email address') && !document.querySelector('[role=dialog]')`);
      const history = (await api(`${resource}/${doc.id}/sent-history`)).data;
      assert.equal(history.length, 4);
      assert.equal(history[0].channel, "email", "Share dialog must send only the selected channel");
      await page("Page.reload");
      await until(`document.querySelectorAll('section tbody tr').length === 4`);
    }
  } finally {
    socket?.close(); browser?.kill();
    if (invoice) await api(`invoices/${invoice.id}`, "DELETE");
    if (quotation) await api(`quotations/${quotation.id}`, "DELETE");
    if (customer) await api(`clients/${customer.id}`, "DELETE");
    await rm(profile, { recursive: true, force: true });
  }
});
