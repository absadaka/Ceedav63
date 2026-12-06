const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { createRequire } = require("node:module");
const path = require("node:path");
const { test } = require("node:test");

const root = path.resolve(__dirname, "../..");
const appRequire = (app) => createRequire(path.join(root, `artifacts/${app}/package.json`));
const webRequire = appRequire("web-app");
const apiRequire = appRequire("api-server");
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
