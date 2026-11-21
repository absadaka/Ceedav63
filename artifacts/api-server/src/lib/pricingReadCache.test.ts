import { describe, expect, it } from "vitest";
import { createPricingReadCache } from "./pricingReadCache";

describe("public pricing read cache", () => {
  it("shares concurrent queries and expires cached values", async () => {
    let now = 0;
    let calls = 0;
    const cache = createPricingReadCache(15_000, () => now);
    const load = async () => ++calls;
    expect(await Promise.all([cache.read("plans", load), cache.read("plans", load)])).toEqual([1, 1]);
    expect(await cache.read("plans", load)).toBe(1);
    now = 15_000;
    expect(await cache.read("plans", load)).toBe(2);
  });

  it("does not cache failed requests", async () => {
    const cache = createPricingReadCache();
    await expect(cache.read("content", async () => { throw new Error("offline"); })).rejects.toThrow("offline");
    expect(await cache.read("content", async () => "recovered")).toBe("recovered");
  });

  it("invalidates both content and plans after edits", async () => {
    const cache = createPricingReadCache();
    await cache.read("content", async () => "old");
    await cache.read("plans", async () => "old");
    cache.clear();
    expect(await cache.read("content", async () => "new")).toBe("new");
    expect(await cache.read("plans", async () => "new")).toBe("new");
  });

  it("does not repopulate invalidated values from an older in-flight query", async () => {
    const cache = createPricingReadCache();
    let resolve!: (value: string) => void;
    const old = cache.read("plans", () => new Promise<string>(r => { resolve = r; }));
    await Promise.resolve();
    cache.clear();
    expect(await cache.read("plans", async () => "new")).toBe("new");
    resolve("old");
    await old;
    expect(await cache.read("plans", async () => "incorrect")).toBe("new");
  });
});
