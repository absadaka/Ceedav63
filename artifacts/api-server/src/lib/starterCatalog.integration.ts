import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { db, pool, tenantsTable, catalogItemsTable, usersTable } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { tenantMiddleware } from "../middleware/requireTenant.js";
import router from "../routes/index.js";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import { starterCatalog } from "@workspace/api-zod/starter-catalog";

if (databaseConnectionConfig().environment !== "development") throw new Error("Synthetic development fixtures only.");
const app = express();
app.set("trust proxy", 1);
app.use(express.json());
app.use("/api", tenantMiddleware, router);
const ids: string[] = [];
const password = `FixtureOnly!${randomUUID()}`;
const key = randomUUID();
async function create(suffix: string, categories: string[], currency: string, services?: unknown[]) {
  const email = `starter-${key}-${suffix}@example.invalid`;
  const res = await request(app).post("/api/onboarding")
    .set("x-forwarded-for", `192.0.2.${ids.length + 1}`).send({
    owner: { name: "Starter catalogue fixture", email, password },
    shop: { name: `Starter fixture ${randomUUID()}`, categories, country: "AE" },
    locale: { currency, timezone: "Asia/Dubai", locale: "en" },
    ...(services === undefined ? {} : { services }),
  });
  assert.equal(res.status, 201, "Synthetic signup should complete");
  ids.push(res.body.tenantId);
  await db.update(usersTable).set({ email_verified: true }).where(eq(usersTable.id, res.body.userId));
  return { id: res.body.tenantId as string, slug: res.body.slug as string, email };
}
const catalog = (tenant: string) => db.select().from(catalogItemsTable).where(eq(catalogItemsTable.tenant_id, tenant));
try {
  const detailing = await create("detailing", ["car_care_detailing"], "GBP");
  const initial = await catalog(detailing.id);
  assert.equal(initial.length, 30);
  assert.equal(initial.filter(item => item.type === "part").length, 15);
  const wash = initial.find(item => item.name === "Exterior hand wash")!;
  assert.equal(wash.unit_price, "11.85");
  // Owner changes must survive creation and sign-in of other workshops.
  await db.update(catalogItemsTable).set({ name: "My hand wash", unit_price: "29.00", is_active: false })
    .where(eq(catalogItemsTable.id, wash.id));
  const before = await catalog(detailing.id);
  const categories = ["general_auto_repair", "auto_mechanical"] as const;
  const mixed = await create("mixed", [...categories], "KWD");
  const combined = await catalog(mixed.id);
  const expected = starterCatalog(categories, "KWD");
  assert.equal(combined.length, expected.length);
  assert.equal(combined.length, 30);
  for (const item of expected) assert.equal(combined.find(row => row.name === item.name)?.unit_price, item.unit_price);
  const custom = await create("edited", ["car_care_detailing"], "EUR", [
    { name: "Owner's custom detailing", type: "labour", unit_price: "47.50", duration_min: 60 },
    { name: "Owner's custom material", type: "part", unit_price: "9.25", duration_min: 0 },
  ]);
  assert.equal((await catalog(custom.id)).length, 2, "Explicit edited catalogue is not replaced by defaults");
  const empty = await create("empty", ["motorcycle_repair"], "USD", []);
  assert.equal((await catalog(empty.id)).length, 0, "Explicit opt-out is respected");
  for (const shop of [detailing, mixed, custom]) {
    const login = await request(app).post("/api/auth/login").send({ email: shop.email, password, tenant: shop.slug });
    assert.equal(login.status, 200);
    const categoriesRes = await request(app).get(`/api/workshop/categories?tenant=${shop.slug}`)
      .set("x-session-token", login.body.sessionToken).expect(200);
    assert.ok(categoriesRes.body.categories.length > 0);
    const settings = await request(app).get(`/api/settings/catalog?tenant=${shop.slug}`)
      .set("x-session-token", login.body.sessionToken).expect(200);
    assert.equal(settings.body.items.length, (await catalog(shop.id)).length);
    await request(app).post("/api/auth/logout").set("x-session-token", login.body.sessionToken).expect(200);
  }
  assert.deepEqual(await catalog(detailing.id), before, "Existing catalogue and owner edits remain unchanged");
  console.info("PASS: specialty signup persistence, monetary values, owner edits, duplicate removal, login/settings reads and existing-catalogue preservation.");
} finally {
  if (ids.length) await db.delete(tenantsTable).where(inArray(tenantsTable.id, ids));
  await pool.end();
}
