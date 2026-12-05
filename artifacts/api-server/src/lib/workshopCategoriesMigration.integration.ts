import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pool } from "@workspace/db";
import { WORKSHOP_CATEGORIES } from "@workspace/api-zod/workshop-categories";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";

if (databaseConnectionConfig().environment !== "development") throw new Error("Development fixtures only.");
const schema = `category_migration_fixture_${randomUUID().replaceAll("-", "")}`;
assert.match(schema, /^[a-z_0-9]+$/);
const client = await pool.connect();
try {
  await client.query("BEGIN");
  // Isolated, transaction-scoped fixtures: no columns are added to real tenants.
  await client.query(`CREATE SCHEMA "${schema}"`);
  await client.query(`CREATE TABLE "${schema}".tenants (id uuid PRIMARY KEY, name text NOT NULL, shop_category text)`);
  const legacy = ["auto_mechanical", "body_fixing", "tires", "electrical_battery", "auto_care", "multi_service"];
  const values = [...WORKSHOP_CATEGORIES.map(category => category.label), ...legacy, "Unrecognised legacy specialty"];
  for (const category of values) {
    await client.query(`INSERT INTO "${schema}".tenants (id, name, shop_category) VALUES ($1,$2,$3)`,
      [randomUUID(), "Unchanged fixture workshop", category]);
  }
  const before = (await client.query(`SELECT * FROM "${schema}".tenants ORDER BY id`)).rows;
  const migration = (await readFile(new URL("../../../../lib/db/migrations/0019_workshop_categories.sql", import.meta.url), "utf8"))
    .replaceAll("public.", `"${schema}".`)
    .replaceAll("table_schema = 'public'", `table_schema = '${schema}'`);
  await client.query(migration);
  const selected = (await client.query(`SELECT * FROM "${schema}".tenant_shop_categories ORDER BY tenant_id`)).rows;
  assert.equal(selected.length, values.length - 1, "All recognized labels and legacy keys are migrated");
  await client.query(migration);
  assert.deepEqual((await client.query(`SELECT * FROM "${schema}".tenant_shop_categories ORDER BY tenant_id`)).rows,
    selected, "Migration is idempotent and never duplicates categories");
  assert.deepEqual((await client.query(`SELECT * FROM "${schema}".tenants ORDER BY id`)).rows,
    before, "All original workshop fields, including unrecognized category values, are retained exactly");
  console.info("PASS: safe legacy category migration, all nine labels, original data preservation and idempotence.");
} finally {
  await client.query("ROLLBACK");
  client.release();
  await pool.end();
}
