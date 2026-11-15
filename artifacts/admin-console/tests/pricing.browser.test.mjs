import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";

const profile = await mkdtemp("/tmp/pricing-ui-");
const browser = spawn("/repl/tools/bin/chromium", ["--headless", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"]);
let socket;
try {
  const endpoint = await new Promise(resolve => browser.stderr.on("data", d => {
    const m = String(d).match(/DevTools listening on (ws:\/\/\S+)/); if (m) resolve(m[1]);
  }));
  socket = new WebSocket(endpoint); await once(socket, "open");
  let seq = 0; const pending = new Map();
  socket.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); } };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++seq; pending.set(id, m => m.error ? reject(Error(m.error.message)) : resolve(m.result));
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const page = (m, p) => send(m, p, sessionId);
  const evaluate = async expression => {
    const r = await page("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    assert.ok(!r.exceptionDetails, r.exceptionDetails?.text); return r.result.value;
  };
  const until = async expression => {
    for (let i = 0; i < 200; i++) {
      if (await evaluate(`Boolean(${expression})`)) return;
      await new Promise(r => setTimeout(r, 100));
    }
    throw Error(`Timed out: ${expression}`);
  };
  const sel = id => `document.querySelector('[data-testid="${id}"]')`;
  const click = async id => { await until(`${sel(id)} && !${sel(id)}.disabled`); await evaluate(`${sel(id)}.click()`); };
  const fill = async (id, value) => {
    await until(sel(id));
    await evaluate(`(()=>{const e=${sel(id)}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  };
  await page("Page.enable");
  await page("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false });
  for (const part of process.env.PRICING_BROWSER_COOKIE.split("; ")) {
    const split = part.indexOf("=");
    await page("Network.setCookie", { name: part.slice(0, split), value: part.slice(split + 1), url: "http://127.0.0.1", path: "/", httpOnly: true });
  }
  const adminUrl = "http://127.0.0.1:80/admin-console/subscriptions/plans";
  await page("Page.navigate", { url: adminUrl });
  await until(sel("button-edit-shared"));
  await until(`${sel("text-shared-feature-0")}?.textContent.includes('Unlimited users')`);
  const shot = await page("Page.captureScreenshot", { format: "png" });
  await writeFile("/tmp/ceeda-pricing-editor.png", Buffer.from(shot.data, "base64"));
  await click("button-edit-shared");
  await fill("input-shared-feature-new", "Browser shared benefit");
  await click("button-icon-shared-feature-new");
  await click("button-icon-shared-feature-new-option-car");
  await click("button-add-shared-feature");
  await click("button-save-shared");
  await until(`!${sel("button-save-shared")}`);
  await page("Page.navigate", { url: adminUrl });
  await until(`document.body.innerText.includes('Browser shared benefit')`);
  await click("button-edit-enterprise-features-enterprise");
  await fill("input-enterprise-feature-new", "Browser Enterprise support");
  await click("button-icon-enterprise-feature-new");
  await click("button-icon-enterprise-feature-new-option-headphones");
  await click("button-add-enterprise-feature");
  await click("button-save-enterprise-features");
  await until(`!${sel("dialog-enterprise-features-enterprise")}`);
  await click("button-edit-plan-starter");
  await fill("input-plan-name", "Starter Browser Test");
  await fill("input-plan-monthly", "101");
  await click("button-save-plan");
  await until(`!${sel("dialog-edit-plan-starter")}`);
  await page("Page.navigate", { url: "http://127.0.0.1:80/pricing" });
  await until(`${sel("text-plan-name-starter")}?.textContent==='Starter Browser Test'`);
  await until(`${sel("text-price-starter")}?.textContent.includes('101')`);
  await until(`document.body.innerText.includes('Browser shared benefit') && document.body.innerText.includes('Browser Enterprise support')`);
  assert.ok(await evaluate(`Array.from(document.querySelectorAll('[data-testid^="text-shared-feature-"]')).find(e=>e.textContent==='Browser shared benefit').querySelector('svg.lucide-car') !== null`));
  await page("Page.navigate", { url: adminUrl });
  await click("button-edit-shared");
  const rowIndex = await evaluate(`Array.from(document.querySelectorAll('[data-testid^="input-shared-feature-"]')).find(e=>e.value==='Browser shared benefit').dataset.testid.split('-').at(-1)`);
  await click(`button-remove-shared-feature-${rowIndex}`);
  await click("button-save-shared");
  await until(`!${sel("button-save-shared")}`);
  await page("Page.navigate", { url: "http://127.0.0.1:80/pricing" });
  await until(sel("list-shared-features"));
  assert.equal(await evaluate(`document.body.innerText.includes('Browser shared benefit')`), false);
  console.log("PASS browser: shared add/remove and chosen icon, Enterprise features, plan name/price, reload and public rendering.");
} finally {
  socket?.close(); browser.kill("SIGTERM");
  await new Promise(r => setTimeout(r, 300)); await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
