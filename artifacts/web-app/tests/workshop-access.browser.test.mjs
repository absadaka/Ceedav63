import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
const fixture = JSON.parse(process.env.ACCESS_BROWSER_FIXTURE || "null");
assert.ok(fixture, "Only run using the isolated API test fixture");
const profile = await mkdtemp("/tmp/workshop-access-ui-");
const browser = spawn("/repl/tools/bin/chromium", ["--headless", "--no-sandbox", "--disable-dev-shm-usage",
  "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"]);
let socket;
const errors = [];
try {
  const endpoint = await new Promise(resolve => browser.stderr.on("data", d => {
    const match = String(d).match(/DevTools listening on (ws:\/\/\S+)/); if (match) resolve(match[1]);
  }));
  socket = new WebSocket(endpoint); await once(socket, "open");
  let seq = 0;
  const pending = new Map();
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++seq; pending.set(id, message => message.error ? reject(Error(message.error.message)) : resolve(message.result));
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id) { pending.get(message.id)?.(message); pending.delete(message.id); }
    if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.text);
  };
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const page = (method, params) => send(method, params, sessionId);
  const evaluate = async expression => {
    const result = await page("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    assert.ok(!result.exceptionDetails, result.exceptionDetails?.text); return result.result.value;
  };
  const until = async expression => {
    for (let n = 0; n < 200; n++) {
      if (await evaluate(`Boolean(${expression})`)) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error(`Browser wait failed: ${expression}\n${await evaluate("document.body.innerText.slice(-1500)")}`);
  };
  const navigate = async path => {
    await page("Page.navigate", { url: `http://127.0.0.1:80${path}` });
    await until("document.readyState === 'complete'");
  };
  const click = async text => {
    const expression = `[...document.querySelectorAll('button')].find(button=>button.textContent.trim()===${JSON.stringify(text)})`;
    await until(`${expression} && !(${expression}).disabled`); await evaluate(`(${expression}).click()`);
  };
  const fill = async (selector, value) => {
    await until(`document.querySelector(${JSON.stringify(selector)})`);
    await evaluate(`(()=>{const node=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(node,${JSON.stringify(value)});node.dispatchEvent(new Event('input',{bubbles:true}));node.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  };
  const setSession = async session => {
    await evaluate(`localStorage.setItem('ceeda_session',${JSON.stringify(JSON.stringify(session))})`);
  };
  const slug = fixture.owner.tenantSlug;
  await page("Page.enable"); await page("Runtime.enable");
  await page("Emulation.setDeviceMetricsOverride", { width: 1360, height: 1100, deviceScaleFactor: 1, mobile: false });
  await navigate(`/${slug}/login`);
  await setSession(fixture.admin);
  await navigate("/team");
  const row = email => `[...document.querySelectorAll('tr')].find(row=>row.textContent.includes(${JSON.stringify(email)}))`;
  await until(row(fixture.admin.email));
  assert.equal(await evaluate(`(${row(fixture.admin.email)}).querySelectorAll('button').length`), 0, "Admin cannot manage own row");
  await until(`(${row(fixture.invite.email)})?.textContent.includes('Pending')`);
  assert.equal(await evaluate(`[...document.querySelectorAll('tr')].filter(row=>row.textContent.includes(${JSON.stringify(fixture.invite.email)})).length`), 1);
  await navigate(`/${slug}/accept-invite?token=${fixture.invite.token}`);
  await until("document.body.innerText.includes('Accept your invitation')");
  await fill("#new-pw", fixture.password); await fill("#confirm-pw", fixture.password);
  await click("Accept & set password");
  await until("document.body.innerText.includes('Invitation accepted')");
  await navigate(`/${slug}/login`);
  await fill('input[type="email"]', fixture.invite.email);
  await fill('input[autocomplete="current-password"]', fixture.password);
  await click("Sign in");
  await until("location.pathname === '/jobs'");
  await navigate("/logout");
  await until(`location.pathname === ${JSON.stringify(`/${slug}/login`)}`);
  assert.equal(await evaluate("localStorage.getItem('ceeda_session')"), null, "Logout cleared session");
  await setSession(fixture.owner);
  await navigate("/team");
  await until(`(${row(fixture.invite.email)})?.textContent.includes('Active')`);
  assert.ok(!(await evaluate(`(${row(fixture.invite.email)}).textContent`)).includes("Never"), "First login recorded last activity");
  await navigate(`/${slug}/account/security`);
  await until("document.body.innerText.includes('Unverified')");
  await page("Page.captureScreenshot", { format: "png" }).then(image => writeFile("/tmp/ceeda-account-security.png", Buffer.from(image.data, "base64")));
  await navigate(`/${slug}/verify-email?token=${fixture.verificationToken}`);
  await until("document.body.innerText.includes('Email verified')");
  await click("Continue to your workshop");
  await until(`location.pathname === '/dashboard' && new URLSearchParams(location.search).get('tenant') === ${JSON.stringify(slug)}`);
  await navigate(`/${slug}/account/security`);
  await until("document.body.innerText.includes('Verified') && !document.body.innerText.includes('Unverified')");
  await navigate(`/${slug}/logout`);
  await until(`location.pathname === ${JSON.stringify(`/${slug}/login`)}`);
  assert.equal(await evaluate("localStorage.getItem('ceeda_session')"), null);
  assert.deepEqual(errors, [], "No uncaught browser exceptions");
  console.log("PASS real-browser single Pending row, protected admin row, invitation password setup, login, activity, verification and both logout paths.");
} finally {
  socket?.close();
  if (browser.exitCode === null && browser.signalCode === null) {
    const exited = once(browser, "exit");
    browser.kill("SIGTERM"); await exited;
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
