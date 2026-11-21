import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
const fixture = JSON.parse(process.env.ALLOWANCE_FIXTURE);
const profile = await mkdtemp("/tmp/job-quota-ui-");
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
    throw Error(`Timed out: ${expression}\n${await evaluate("document.body.innerText.slice(-1800)")}`);
  };
  const sel = id => `document.querySelector('[data-testid="${id}"]')`;
  const click = async id => { await until(`${sel(id)} && !${sel(id)}.disabled`); await evaluate(`${sel(id)}.click()`); };
  await page("Page.enable");
  await page("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  const init = await page("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem('ceeda_session',${JSON.stringify(JSON.stringify(fixture.owner))});` });
  const base = "http://127.0.0.1:80";
  await page("Page.navigate", { url: `${base}/settings/billing?tenant=${fixture.owner.tenantSlug}&checkout=success` });
  await until(`${sel("text-usage-count")}?.textContent.includes('30')`);
  await until(sel("status-upgrade-pending"));
  assert.equal(await evaluate(`!!${sel("text-usage-unlimited")}`), false, "Redirect is not proof of paid upgrade");
  await click("button-dismiss-pending");
  await evaluate(`fetch('/api/jobs?tenant=${fixture.owner.tenantSlug}',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'service_job'})}).then(r=>r.json())`);
  await until(sel("dialog-job-limit"));
  await until(sel("button-job-limit-upgrade"));
  assert.ok(await evaluate(`${sel("text-job-limit-description")}.textContent.includes('accessible')`));
  const shot = await page("Page.captureScreenshot", { format: "png" });
  await writeFile("/tmp/ceeda-job-limit.png", Buffer.from(shot.data, "base64"));
  await click("button-job-limit-close");
  // Missing Stripe configuration must display an error, not unlock access.
  await click("button-upgrade-professional");
  await until(sel("error-upgrade"));
  assert.equal(await evaluate(`!!${sel("text-usage-unlimited")}`), false);
  await page("Page.removeScriptToEvaluateOnNewDocument", { identifier: init.identifier });
  await page("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem('ceeda_session',${JSON.stringify(JSON.stringify(fixture.admin))});` });
  await page("Page.navigate", { url: `${base}/jobs?tenant=${fixture.admin.tenantSlug}` });
  await until(`document.body.innerText.includes('Job Cards')`);
  await evaluate(`fetch('/api/jobs?tenant=${fixture.admin.tenantSlug}',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'service_job'})}).then(r=>r.json())`);
  await until(sel("text-job-limit-ask-owner"));
  assert.equal(await evaluate(`!!${sel("button-job-limit-upgrade")}`), false);
  console.log("PASS browser: real API quota dialog, owner upgrade, non-owner guidance, usage meter, failed upgrade and untrusted success redirect.");
} finally {
  socket?.close(); browser.kill("SIGTERM");
  await new Promise(r => setTimeout(r, 300)); await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
