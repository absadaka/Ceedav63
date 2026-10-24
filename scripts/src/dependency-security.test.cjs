const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const path = require("node:path");
const { test } = require("node:test");

// Resolve real application dependencies, rather than test-only installations.
const root = path.resolve(__dirname, "../..");
const webRequire = createRequire(path.join(root, "artifacts/web-app/package.json"));
const technicianRequire = createRequire(path.join(root, "artifacts/technician/package.json"));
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

test("the technician validation-error adapter supports Zod 4 errors", () => {
  const { z: mobileZod } = technicianRequire("zod");
  const { fromZodError } = technicianRequire("zod-validation-error");
  const result = mobileZod.object({ name: mobileZod.string() }).safeParse({ name: 1 });
  assert.equal(result.success, false);
  assert.match(fromZodError(result.error).message, /name/);
});

test("GHSA-ch52-4w7c-c8xp: max-stale cannot reuse security-zeroed shared responses", () => {
  const ngrokRequire = createRequire(technicianRequire.resolve("@expo/ngrok"));
  const gotRequire = createRequire(ngrokRequire.resolve("got"));
  const cacheRequire = createRequire(gotRequire.resolve("cacheable-request"));
  const CachePolicy = cacheRequire("http-cache-semantics");
  const request = { url: "https://example.com/session", method: "GET", headers: {} };
  const restrictedResponses = [
    { "set-cookie": "session=synthetic-test-value", "cache-control": "max-age=600" },
    { "cache-control": "no-cache, stale-while-revalidate=600" },
    { "cache-control": "no-store" },
    { "cache-control": "private, max-age=600" },
    { "cache-control": "proxy-revalidate, max-age=600" },
    { "cache-control": "max-age=600", vary: "*" },
  ];
  for (const headers of restrictedResponses) {
    const policy = new CachePolicy(request, { status: 200, headers });
    for (const directive of ["max-stale", "max-stale=999999999"]) {
      const incoming = { ...request, headers: { "cache-control": directive } };
      assert.equal(policy.satisfiesWithoutRevalidation(incoming), false, JSON.stringify(headers));
      // Also cover cache policy serialization used by persistent caches.
      assert.equal(CachePolicy.fromObject(policy.toObject()).satisfiesWithoutRevalidation(incoming), false);
    }
  }
  const publicPolicy = new CachePolicy(request, {
    status: 200, headers: { "cache-control": "public, max-age=600" },
  });
  assert.equal(publicPolicy.satisfiesWithoutRevalidation(request), true);
  // Do not disable legitimate stale caching merely because max-age is zero.
  const stalePublicPolicy = new CachePolicy(request, {
    status: 200, headers: { "cache-control": "public, max-age=0" },
  });
  assert.equal(stalePublicPolicy.satisfiesWithoutRevalidation({
    ...request, headers: { "cache-control": "max-stale=600" },
  }), true);
});
