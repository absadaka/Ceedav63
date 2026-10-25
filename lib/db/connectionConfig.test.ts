import { test } from "node:test";
import assert from "node:assert/strict";
import { databaseConnectionConfig, developmentConnectionConfig } from "./src/connectionConfig.js";

const live = "postgresql://postgres:fictional@db.liveproject.supabase.co:5432/postgres";
const dev = "postgresql://postgres.devproject:fictional@aws-0-eu-west-1.pooler.supabase.com:5432/postgres";
const env = { SUPABASE_DATABASE_URL: live, SUPABASE_DEVELOPMENT_DATABASE_URL: dev };

test("preview selects only development, including production-mode builds/scripts", () => {
  for (const NODE_ENV of [undefined, "development", "test", "production"]) {
    const config = databaseConnectionConfig({ ...env, NODE_ENV });
    assert.equal(config.connectionString, dev);
    assert.equal(config.source, "SUPABASE_DEVELOPMENT_DATABASE_URL");
    assert.equal(config.environment, "development");
  }
});

test("deployment keeps the original production connection verbatim", () => {
  const config = databaseConnectionConfig({ ...env, REPLIT_DEPLOYMENT: "1" });
  assert.equal(config.connectionString, live);
  assert.equal(config.environment, "production");
  assert.equal(databaseConnectionConfig({ SUPABASE_DATABASE_URL: live, REPLIT_DEPLOYMENT: "1" }).connectionString, live);
});

test("missing secrets never fall back to live or managed databases", () => {
  assert.throws(() => databaseConnectionConfig({ SUPABASE_DATABASE_URL: live, DATABASE_URL: dev }), /SUPABASE_DEVELOPMENT_DATABASE_URL is required/);
  assert.throws(() => databaseConnectionConfig({ ...env, SUPABASE_DATABASE_URL: undefined, REPLIT_DEPLOYMENT: "1", DATABASE_URL: dev }), /SUPABASE_DATABASE_URL is required/);
  assert.throws(() => databaseConnectionConfig({ SUPABASE_DEVELOPMENT_DATABASE_URL: dev }), /verify development database isolation/);
});

test("same project is rejected despite different passwords, users, ports or endpoints", () => {
  for (const url of [
    live,
    "postgresql://another:changed@db.liveproject.supabase.co:6543/postgres",
    "postgresql://postgres.liveproject:changed@aws-0-eu-west-1.pooler.supabase.com:6543/postgres",
    "postgresql://custom_role.liveproject:changed@aws-1-us-east-1.pooler.supabase.com:6543/postgres",
  ]) {
    assert.throws(() => databaseConnectionConfig({ ...env, SUPABASE_DEVELOPMENT_DATABASE_URL: url }), /separate database projects/);
  }
});

test("a pooler username without a project reference cannot bypass isolation", () => {
  assert.throws(() => databaseConnectionConfig({
    ...env,
    SUPABASE_DEVELOPMENT_DATABASE_URL: "postgresql://postgres:fictional@aws-0-eu-west-1.pooler.supabase.com:5432/postgres",
  }), /project reference/);
});

test("invalid connection errors never reveal credentials", () => {
  const secret = "not-a-url-with-private-password";
  assert.throws(
    () => databaseConnectionConfig({ ...env, SUPABASE_DEVELOPMENT_DATABASE_URL: secret }),
    (error: Error) => !error.message.includes(secret) && error.message.includes("valid PostgreSQL"),
  );
});

test("seeding is forbidden in deployments", () => {
  assert.throws(() => developmentConnectionConfig({ ...env, REPLIT_DEPLOYMENT: "1" }), /cannot run in a production/);
});
