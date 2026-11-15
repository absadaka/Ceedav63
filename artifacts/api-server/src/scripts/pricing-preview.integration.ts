import assert from "node:assert/strict";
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
  console.log("PASS preview prices, authenticated feature add/remove persistence, public catalog refresh and anonymous write protection.");
} finally {
  await pool.end();
}
