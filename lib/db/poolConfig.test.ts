import { test } from "node:test";
import assert from "node:assert/strict";
import { databasePoolConfig } from "./src/poolConfig";

test("limits production processes to three connections", () => {
  assert.equal(databasePoolConfig(true).max, 3);
});

test("preview consumes fewer connections and no permanent minimum", () => {
  assert.equal(databasePoolConfig(false).max, 2);
  assert.equal(databasePoolConfig(false).min, 0);
});

test("idle connections are released promptly and waits are bounded", () => {
  for (const production of [true, false]) {
    const options = databasePoolConfig(production);
    assert.equal(options.idleTimeoutMillis, 10_000);
    assert.equal(options.connectionTimeoutMillis, 10_000);
    assert.equal(options.maxLifetimeSeconds, 300);
  }
});
