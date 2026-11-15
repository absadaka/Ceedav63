import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { pool } from "@workspace/db";
import { developmentConnectionConfig } from "../../../../lib/db/src/connectionConfig";

developmentConnectionConfig();
const base = "http://127.0.0.1:80";
try {
  const initial = await fetch(`${base}/api/plans`).then(r => r.json());
  assert.equal(initial.plans.find((p: any) => p.plan_key === "starter").monthly_price, 99);
  assert.equal(initial.plans.find((p: any) => p.plan_key === "professional").monthly_price, 199);
  const { rows: admins } = await pool.query("SELECT email FROM users WHERE role='platform_admin' AND tenant_id IS NULL AND deleted_at IS NULL AND is_active=true ORDER BY created_at DESC LIMIT 1");
  assert.ok(admins[0], "Development admin exists");
  assert.ok(process.env.DEVELOPMENT_PLATFORM_ADMIN_PASSWORD, "Testing admin secret configured");
  const login = await fetch(`${base}/api/admin/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: admins[0].email, password: process.env.DEVELOPMENT_PLATFORM_ADMIN_PASSWORD }),
  });
  assert.equal(login.status, 200, "Testing admin login succeeds");
  const cookie = login.headers.getSetCookie().map(c => c.split(";")[0]).join("; ");
  const headers = { Cookie: cookie, "Content-Type": "application/json" };
  const catalog = await fetch(`${base}/api/admin/plans`, { headers }).then(r => r.json());
  const plan = catalog.plans.find((p: any) => p.plan_key === "starter");
  const original = plan.features;
  const marker = "Pricing integration test feature";
  try {
    const saved = await fetch(`${base}/api/admin/plans/${plan.id}`, {
      method: "PUT", headers, body: JSON.stringify({ features: [...original, marker] }),
    });
    assert.equal(saved.status, 200);
    const read = await fetch(`${base}/api/plans`).then(r => r.json());
    assert.ok(read.plans.find((p: any) => p.plan_key === "starter").features.includes(marker), "Admin-added feature reaches public API");
  } finally {
    const restored = await fetch(`${base}/api/admin/plans/${plan.id}`, {
      method: "PUT", headers, body: JSON.stringify({ features: original }),
    });
    assert.equal(restored.status, 200);
  }
  const removed = await fetch(`${base}/api/plans`).then(r => r.json());
  assert.deepEqual(removed.plans.find((p: any) => p.plan_key === "starter").features, original, "Admin removal persists");
  const denied = await fetch(`${base}/api/admin/plans/${plan.id}`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ features: [] }),
  });
  assert.equal(denied.status, 401);
  const contentUrl = `${base}/api/admin/pricing-content`;
  const originalContent = await fetch(contentUrl, { headers }).then(r => r.json());
  assert.ok("shared_features" in originalContent);
  try {
    const content = {
      shared_features: [{ text: "Shared test benefit", icon: "users" }],
      plan_features: { enterprise: [{ text: "Dedicated test support", icon: "headphones" }], starter: [] },
    };
    const save = await fetch(contentUrl, { method: "PUT", headers, body: JSON.stringify(content) });
    assert.equal(save.status, 200);
    assert.deepEqual(await fetch(`${base}/api/pricing-content`).then(r => r.json()), content, "Shared and Enterprise features/icons persist publicly");
    const invalid = await fetch(contentUrl, { method: "PUT", headers, body: JSON.stringify({ ...content, shared_features: [{ text: "Invalid icon", icon: "script" }] }) });
    assert.equal(invalid.status, 400);
    const duplicate = await fetch(contentUrl, { method: "PUT", headers, body: JSON.stringify({ ...content, shared_features: [{ text: "Duplicate", icon: "car" }, { text: " duplicate ", icon: "check" }] }) });
    assert.equal(duplicate.status, 400);
    const empty = { shared_features: [], plan_features: { enterprise: [] } };
    assert.equal((await fetch(contentUrl, { method: "PUT", headers, body: JSON.stringify(empty) })).status, 200);
    assert.deepEqual(await fetch(`${base}/api/pricing-content`).then(r => r.json()), empty, "Removing all features remains empty, not legacy fallback");
    assert.equal((await fetch(contentUrl, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(content) })).status, 401);
    if (process.env.RUN_PRICING_BROWSER === "1") {
      await fetch(contentUrl, { method: "PUT", headers, body: JSON.stringify(originalContent) });
      const browser = spawn("node", ["../../artifacts/admin-console/tests/pricing.browser.test.mjs"], {
        stdio: "inherit",
        env: { ...process.env, PRICING_BROWSER_COOKIE: cookie },
      });
      const [code] = await once(browser, "exit");
      assert.equal(code, 0, "Pricing browser tests pass");
    }
  } finally {
    assert.equal((await fetch(contentUrl, { method: "PUT", headers, body: JSON.stringify(originalContent) })).status, 200);
    assert.equal((await fetch(`${base}/api/admin/plans/${plan.id}`, { method: "PUT", headers, body: JSON.stringify({
      name: plan.name, monthly_price: plan.monthly_price, annual_price: plan.annual_price,
      features: original, description: plan.description, badge: plan.badge,
    }) })).status, 200);
  }
  console.log("PASS shared/Enterprise feature and icon persistence, empty sections, validation and anonymous protection.");
  console.log("PASS preview prices, authenticated feature add/remove persistence, public catalog refresh and anonymous write protection.");
} finally {
  await pool.end();
}
