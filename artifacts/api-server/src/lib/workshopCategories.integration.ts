import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { db, pool, tenantsTable, tenantShopCategoriesTable, usersTable } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { tenantMiddleware } from "../middleware/requireTenant.js";
import router from "../routes/index.js";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";

if (databaseConnectionConfig().environment !== "development") throw new Error("Development fixtures only.");
const app = express();
app.use(express.json());
app.use("/api", tenantMiddleware, router);
const ids: string[] = [];
const password = `FixtureOnly!${randomUUID()}`;
const emailPrefix = `category-fixture-${randomUUID()}`;

async function createWorkshop(suffix: string, categories: string[]) {
  const email = `${emailPrefix}-${suffix}@example.invalid`;
  const response = await request(app).post("/api/onboarding").send({
    owner: { name: "Category fixture owner", email, password },
    shop: { name: `Category fixture ${randomUUID()}`, categories, country: "AE" },
    plan: "professional", services: [],
  });
  assert.equal(response.status, 201, "Real signup transaction succeeds");
  ids.push(response.body.tenantId);
  await db.update(usersTable).set({ email_verified: true }).where(eq(usersTable.id, response.body.userId));
  return { id: response.body.tenantId as string, slug: response.body.slug as string, email };
}

try {
  const first = await createWorkshop("one", ["auto_mechanical"]);
  const firstBefore = await db.select().from(tenantsTable).where(eq(tenantsTable.id, first.id));
  const second = await createWorkshop("many", ["bodywork_painting", "ev_hybrid_specialists", "mobile_mechanics"]);
  assert.deepEqual(await db.select().from(tenantsTable).where(eq(tenantsTable.id, first.id)), firstBefore,
    "Creating a different workshop preserves all existing workshop information");

  async function login(workshop: typeof first) {
    const result = await request(app).post("/api/auth/login").send({ email: workshop.email, password, tenant: workshop.slug });
    assert.equal(result.status, 200, "Workshop owner can sign in");
    assert.ok(result.body.sessionToken);
    return result.body.sessionToken as string;
  }
  const read = (slug: string, token?: string) => {
    const call = request(app).get(`/api/workshop/categories?tenant=${slug}`);
    return token ? call.set("x-session-token", token) : call;
  };
  let token = await login(second);
  const selected = await read(second.slug, token).expect(200);
  assert.equal(selected.body.tenant_id, second.id);
  assert.deepEqual(selected.body.categories.map((category: any) => category.key),
    ["bodywork_painting", "ev_hybrid_specialists", "mobile_mechanics"]);

  await read(first.slug, token).expect(403);
  await read(second.slug).expect(401);
  await request(app).get(`/api/workshop/categories?tenant=${second.slug}&tenant_id=${first.id}`)
    .set("x-session-token", token).expect(200).then(response => {
      assert.equal(response.body.tenant_id, second.id, "Client-supplied tenant_id cannot override verified ownership");
    });
  await request(app).post("/api/auth/logout").set("x-session-token", token).expect(200);
  token = await login(second);
  assert.deepEqual((await read(second.slug, token).expect(200)).body, selected.body,
    "Category selections persist after logout and a fresh login");
  const firstToken = await login(first);
  assert.deepEqual((await read(first.slug, firstToken).expect(200)).body.categories,
    [{ key: "auto_mechanical", label: "Auto Mechanical" }]);

  // Metadata must not be tied to manager-only settings access.
  const [user] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.tenant_id, first.id));
  const { invalidateUser } = await import("./authCache.js");
  for (const role of ["technician", "parts_manager", "service_advisor", "receptionist", "cashier"] as const) {
    await db.update(usersTable).set({ role }).where(eq(usersTable.id, user.id));
    invalidateUser(user.id);
    await read(first.slug, firstToken).expect(200);
  }
  assert.equal((await db.select().from(tenantShopCategoriesTable)
    .where(eq(tenantShopCategoriesTable.tenant_id, second.id))).length, 3);
  console.info("PASS: real single/multi-category signup, existing workshop preservation, logout/login persistence, isolation, and all staff roles.");
} finally {
  if (ids.length) await db.delete(tenantsTable).where(inArray(tenantsTable.id, ids));
  await pool.end();
}
