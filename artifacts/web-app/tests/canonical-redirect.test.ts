import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { request } from "node:http";
import { canonicalRedirect } from "../canonicalRedirect";

function fetch(url: string, options: { method?: string; headers?: Record<string, string>; redirect?: string } = {}) {
  return new Promise<{ status: number; headers: { get: (key: string) => string | undefined } }>((resolve, reject) => {
    const req = request(url, { method: options.method, headers: options.headers }, res => {
      res.resume();
      resolve({ status: res.statusCode!, headers: { get: key => res.headers[key] as string | undefined } });
    });
    req.on("error", reject);
    req.end();
  });
}

test("old website domains redirect permanently without losing paths or queries", async () => {
  const app = express();
  app.use(canonicalRedirect(true));
  app.use((_req, res) => res.send("unchanged"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address() as { port: number };
  const origin = `http://127.0.0.1:${address.port}`;
  try {
    for (const host of ["ceeda.me", "www.ceeda.me", "CEEDA.ME:443"]) {
      for (const path of ["/", "/demo?utm_source=old", "/blog/auto-repair-shop-workflow", "/jobs/a%20b", "//other.example/path"]) {
        const r = await fetch(origin + path, { headers: { host }, redirect: "manual" });
        assert.equal(r.status, 301);
        assert.equal(r.headers.get("location"), "https://getceeda.com" + path);
      }
    }
    const proxied = await fetch(origin + "/demo", { headers: { "x-forwarded-host": "ceeda.me" }, redirect: "manual" });
    assert.equal(proxied.status, 301);
    for (const host of ["getceeda.com", "preview.replit.dev", "ceeda.me.attacker.test"]) {
      assert.equal((await fetch(origin, { headers: { host }, redirect: "manual" })).status, 200);
    }
    assert.equal((await fetch(origin, { method: "POST", headers: { host: "ceeda.me" }, redirect: "manual" })).status, 200);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("preview never redirects to production", () => {
  let passed = false;
  canonicalRedirect(false)({} as never, {} as never, () => { passed = true; });
  assert.equal(passed, true);
});
