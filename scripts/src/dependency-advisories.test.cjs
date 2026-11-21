const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const { createRequire } = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const root = path.resolve(__dirname, "../..");
const appRequire = (app) => createRequire(path.join(root, `artifacts/${app}/package.json`));
const webRequire = appRequire("web-app");
const apiRequire = appRequire("api-server");
const mobileRequire = appRequire("technician");
const cliRequire = createRequire(mobileRequire.resolve("@expo/cli/package.json"));
const routerRequire = createRequire(mobileRequire.resolve("expo-router/package.json"));
const queryRequire = createRequire(routerRequire.resolve("query-string"));
const storageRequire = createRequire(apiRequire.resolve("@google-cloud/storage"));
const rssRequire = createRequire(webRequire.resolve("@astrojs/rss"));

// Run CPU-exhaustion probes in killable children. node:test timeouts alone
// cannot stop a synchronous dependency from blocking the event loop.
function boundedProbe(modulePath, probe) {
  const result = spawnSync(process.execPath, [
    "-e",
    `const assert = require("node:assert/strict");
     const dependency = require(${JSON.stringify(modulePath)});
     (${probe.toString()})(dependency);`,
  ], { timeout: 5000, encoding: "utf8" });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
}

test("GHSA-qr28-fpjm-wq7f: router decoder handles many distinct malformed runs promptly", () => {
  boundedProbe(queryRequire.resolve("decode-uri-component"), (module) => {
    const decode = module.default || module;
    let payload = "";
    for (let i = 0; i < 32000; i++) {
      payload += `%${(i >> 8).toString(16).padStart(2, "0")}%${(i % 256).toString(16).padStart(2, "0")}x`;
    }
    assert.ok(decode(payload + "%zz").endsWith("%zz"));
    assert.equal(decode("hello%20world%21"), "hello world!");
    assert.equal(decode("%C3%A5"), "å");
  });
});

test("GHSA-6pq8-jhm2-2vcw: Express and Stripe serializers tolerate hostile comma-array elements", () => {
  const expressRequire = createRequire(apiRequire.resolve("express"));
  const stripeRequire = createRequire(require.resolve("stripe"));
  for (const consumer of [expressRequire, stripeRequire]) {
    const qs = consumer("qs");
    for (const encodeValuesOnly of [false, true]) {
      for (const input of [
        JSON.parse('{"a":[{"toString":"x"}]}'),
        qs.parse("a[0][toString]=x", { allowPrototypes: true }),
        qs.parse("a[][b]=c", { plainObjects: true }),
      ]) {
        assert.doesNotThrow(() => qs.stringify(input, { arrayFormat: "comma", encodeValuesOnly }));
      }
    }
    assert.equal(qs.stringify({ a: ["x", "y"] }, { arrayFormat: "comma" }), "a=x%2Cy");
    assert.deepEqual(qs.parse("a[b]=c"), { a: { b: "c" } });
  }
});

test("GHSA-474x-hrwr-fgx4: storage and RSS XML parsers reject unterminated stop nodes promptly", () => {
  for (const consumer of [storageRequire, rssRequire]) {
    boundedProbe(consumer.resolve("fast-xml-parser"), ({ XMLParser }) => {
      const parser = new XMLParser({ stopNodes: ["stop"] });
      assert.throws(() => parser.parse("<stop>" + "<a ".repeat(100000)));
      assert.deepEqual(new XMLParser().parse("<root><name>CEEDA</name></root>"), {
        root: { name: "CEEDA" },
      });
    });
  }
});

test("GHSA-g3hv-75wg-m249: Expo minimatch bounds pattern amplification and preserves normal matching", () => {
  boundedProbe(cliRequire.resolve("minimatch"), ({ Minimatch, minimatch }) => {
    assert.throws(() => new Minimatch("**/../a/b/".repeat(20) + "target", {
      optimizationLevel: 2, braceExpandMax: 32,
    }), /too many patterns/);
    assert.equal(minimatch("app/jobs/index.tsx", "**/*.{ts,tsx}"), true);
    assert.equal(minimatch("app/jobs/index.js", "**/*.{ts,tsx}"), false);
    assert.equal(minimatch("node_modules/pkg/index.ts", "node_modules/**"), true);
  });
});

test("GHSA-3g3m-2fjr-6pw4: Expo glob stops filesystem traversal after cancellation", async () => {
  const { glob, globSync, globStream } = cliRequire("glob");
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "ceeda-glob-security-"));
  try {
    for (let i = 0; i < 5; i++) {
      fs.mkdirSync(path.join(cwd, `branch${i}`, "nested"), { recursive: true });
      fs.writeFileSync(path.join(cwd, `branch${i}`, "nested", "file.ts"), "");
    }
    assert.equal(globSync("**/*.ts", { cwd }).length, 5);
    assert.equal((await glob("**/*.ts", { cwd })).length, 5);
    for (const stream of [false, true]) {
      const controller = new AbortController();
      const reason = new Error("test traversal budget exhausted");
      let reads = 0;
      const instrumentedFs = {
        ...fs,
        readdir(...args) {
          reads++;
          const callback = args.pop();
          fs.readdir(...args, (error, entries) => {
            controller.abort(reason);
            callback(error, entries);
          });
        },
      };
      const options = { cwd, fs: instrumentedFs, signal: controller.signal };
      const walk = stream
        ? (async () => { for await (const entry of globStream("**/*", options)) void entry; })()
        : glob("**/*", options);
      await assert.rejects(walk, /test traversal budget exhausted/);
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(reads, 1, "must not descend into child directories after abort");
    }
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
