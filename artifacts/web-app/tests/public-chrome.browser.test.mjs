import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";

test("blog header mounts without runtime errors and opens Digital Check-in in column two", { timeout: 45000 }, async () => {
  const profile = await mkdtemp("/tmp/public-chrome-");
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
    const errors = [];
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
    socket.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const callback = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) callback.reject(new Error(JSON.stringify(message.error)));
        else callback.resolve(message.result);
      } else if (message.method === "Runtime.exceptionThrown") {
        errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
      }
    };
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const evaluate = async expression => {
      const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
      return result.result.value;
    };
    await send("Runtime.enable", {}, sessionId);
    await send("Page.enable", {}, sessionId);
    await send("Network.enable", {}, sessionId);
    await send("Network.setBlockedURLs", { urls: ["*posthog*", "*google-analytics*", "*/api/website-visitors*"] }, sessionId);
    await send("Page.navigate", { url: `${process.env.PREVIEW_URL || "http://localhost:80"}/blog/about` }, sessionId);
    const ready = await evaluate(`new Promise(resolve => {
      const deadline = Date.now() + 15000;
      const timer = setInterval(() => {
        const button = document.querySelector('#ceeda-public-header button[aria-controls="features-megamenu"]');
        if (button) {
          button.click();
          const link = document.querySelector('#features-megamenu a[href="/features#digital-check-in"]');
          if (link) { clearInterval(timer); resolve(link.parentElement === document.querySelector('#features-megamenu > div > div:nth-child(2)')); }
        }
        if (Date.now() > deadline) { clearInterval(timer); resolve(false); }
      }, 300);
    })`);
    assert.equal(ready, true, "Client mounts and Digital Check-in appears in the second menu column");
    assert.deepEqual(errors, [], "No uncaught browser exceptions");
  } finally {
    socket?.close();
    browser.kill("SIGTERM");
    await once(browser, "exit").catch(() => {});
    await rm(profile, { recursive: true, force: true });
  }
});
