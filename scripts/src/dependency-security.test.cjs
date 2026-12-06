const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const path = require("node:path");
const { test } = require("node:test");

// Resolve real application dependencies, rather than test-only installations.
const root = path.resolve(__dirname, "../..");
const webRequire = createRequire(path.join(root, "artifacts/web-app/package.json"));
const { z } = webRequire("zod");

test("GHSA-mrhx-c7xc-m3w5: constrained arrays reject oversized input before validating children", async () => {
  let visits = 0;
  const item = z.string().refine(() => { visits++; return false; });
  const schema = z.array(item).max(2);
  const input = Array(10_000).fill("invalid");
  for (const result of [schema.safeParse(input), await schema.safeParseAsync(input)]) {
    assert.equal(result.success, false);
    assert.equal(result.error.issues.length, 1);
    assert.equal(result.error.issues[0].code, "too_big");
  }
  assert.equal(visits, 0);
  assert.deepEqual(z.array(z.string()).max(2).parse(["valid"]), ["valid"]);
});

test("Zod 4 remains compatible with each web app's form resolver", async () => {
  for (const app of ["web-app", "admin-console", "mockup-sandbox"]) {
    const appRequire = createRequire(path.join(root, `artifacts/${app}/package.json`));
    const { z: appZod } = appRequire("zod");
    const { zodResolver } = appRequire("@hookform/resolvers/zod");
    const resolve = zodResolver(appZod.object({ email: appZod.string().email() }));
    const options = { fields: {}, shouldUseNativeValidation: false };
    const invalid = await resolve({ email: "invalid" }, {}, options);
    assert.equal(invalid.errors.email.type, "invalid_format", app);
    const valid = await resolve({ email: "test@example.com" }, {}, options);
    assert.deepEqual(valid.errors, {}, app);
    assert.equal(valid.values.email, "test@example.com", app);
  }
});
