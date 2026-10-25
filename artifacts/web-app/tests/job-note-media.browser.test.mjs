import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";

// Uses fictional responses in this browser only. No login, database writes or live job data.
test("job inspection and report tabs tolerate legacy empty-object media", { timeout: 45_000 }, async () => {
  const profile = await mkdtemp(join(tmpdir(), "ceeda-job-media-"));
  const browser = spawn(process.env.CHROMIUM_PATH || "/repl/tools/bin/chromium", [
    "--headless", "--no-sandbox", "--disable-dev-shm-usage",
    "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  let socket;
  try {
    const endpoint = await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error("Chromium startup timed out")), 10_000);
      browser.once("error", reject);
      browser.stderr.on("data", data => {
        const match = String(data).match(/DevTools listening on (ws:\/\/\S+)/);
        if (match) { clearTimeout(deadline); resolve(match[1]); }
      });
    });
    socket = new WebSocket(endpoint);
    await once(socket, "open");
    let sequence = 0;
    const pending = new Map();
    const errors = [];
    socket.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const request = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) request.reject(new Error(message.error.message));
        else request.resolve(message.result);
      } else if (message.method === "Runtime.exceptionThrown") {
        errors.push(message.params.exceptionDetails.exception?.description);
      } else if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
        errors.push(message.params.args.map(arg => arg.description ?? arg.value).join(" "));
      }
    };
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

    for (const status of ["on_hold", "in_progress"]) {
      for (const media of [{}, [], [{ kind: "image", url: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" }]]) {
        const { targetId } = await send("Target.createTarget", { url: "about:blank" });
        const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
        const page = (method, params) => send(method, params, sessionId);
        await page("Runtime.enable");
        await page("Page.enable");
        const note = { id: "note-fixture", note: "Fictional regression test note", media, created_at: "2026-10-25T00:00:00Z" };
        const fixture = {
          job: { id: "media-fixture", ref: "JOB-TEST", status, type: "service_job", priority: "normal", client_name: "Fictional Customer" },
          parts: [], photos: [], statusHistory: [], assignments: [], timeLogs: [], totalMinutes: 0,
          quotation: null, invoices: [], techNotes: [note], reportNotes: [note],
        };
        await page("Page.addScriptToEvaluateOnNewDocument", {
          source: `{
            const original = window.fetch;
            window.fetch = (input, options) => {
              const url = String(input instanceof Request ? input.url : input);
              if (url.includes('/api/jobs/media-fixture')) {
                return Promise.resolve(new Response(JSON.stringify(${JSON.stringify(fixture)}), { status: 200, headers: { 'Content-Type': 'application/json' } }));
              }
              return original(input, options);
            };
          }`,
        });
        errors.length = 0;
        await page("Page.navigate", { url: `${process.env.TEST_BASE_URL || "http://localhost:80"}/jobs/media-fixture` });
        let text = "";
        const deadline = Date.now() + 8_000;
        do {
          await new Promise(resolve => setTimeout(resolve, 100));
          const result = await page("Runtime.evaluate", { expression: "document.body?.innerText ?? ''", returnByValue: true });
          text = result.result.value;
        } while (!text.includes(note.note) && !text.includes("This page couldn’t be loaded") && Date.now() < deadline);
        assert.ok(text.includes(note.note), `${status}, media=${JSON.stringify(media)}: note did not render. ${errors.join("\n")}`);
        assert.ok(!text.includes("This page couldn’t be loaded"));
        const images = await page("Runtime.evaluate", { expression: 'document.querySelectorAll(\'img[alt="Note attachment"]\').length', returnByValue: true });
        assert.equal(images.result.value, Array.isArray(media) ? media.length : 0);
        assert.equal(errors.length, 0, errors.join("\n"));
        await send("Target.closeTarget", { targetId });
      }
    }
  } finally {
    socket?.close();
    const stopped = once(browser, "exit");
    browser.kill();
    await stopped;
    await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});
