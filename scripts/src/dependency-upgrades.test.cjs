const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

// Keep the workspace-wide version guard independent of the removed Expo CLI.
// Packages used exclusively by that app may legitimately disappear entirely.
test("remaining lockfile packages retain the dependency security fixes", () => {
  const lock = fs.readFileSync(path.resolve(__dirname, "../../pnpm-lock.yaml"), "utf8");
  const minimums = {
    "cross-spawn": [7, 1, 2],
    dompurify: [3, 5, 0],
    minimatch: [11, 0, 10],
    tar: [8, 0, 5],
    ws: [8, 23, 1],
    terser: [5, 51, 4],
    "node-forge": [1, 4, 4],
  };
  for (const [name, minimum] of Object.entries(minimums)) {
    const entries = lock.matchAll(new RegExp(`^  '?${name}@(\\d+)\\.(\\d+)\\.(\\d+)([^\\n]*):$`, "gm"));
    for (const entry of entries) {
      const version = entry.slice(1, 4).map(Number);
      assert.equal(version[0], minimum[0], `${name}: review security coverage for a major-version change`);
      assert.ok(
        version[1] > minimum[1] || (version[1] === minimum[1] && version[2] >= minimum[2]),
        `${name}@${version.join(".")} is below the security minimum`,
      );
      assert.ok(!entry[4].startsWith("-"), `${name}: prereleases require explicit security review`);
    }
  }
});
