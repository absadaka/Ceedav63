import { describe, expect, it } from "vitest";
import { trialExpired, trialLockApplies } from "./trialAccess";

const now = new Date("2026-12-03T12:00:00Z");
const ended = new Date("2026-12-01T00:00:00Z");
const running = new Date("2026-12-10T00:00:00Z");

describe("trialExpired", () => {
  it("locks a trial that ended without a subscription", () => {
    expect(trialExpired({ status: "trial", trial_ends_at: ended, stripe_subscription_status: null }, now)).toBe(true);
    expect(trialExpired({ status: "trial", trial_ends_at: ended, stripe_subscription_status: "canceled" }, now)).toBe(true);
    expect(trialExpired({ status: "trial", trial_ends_at: ended, stripe_subscription_status: "incomplete" }, now)).toBe(true);
  });

  it("keeps running trials, paid workshops and open subscriptions unlocked", () => {
    expect(trialExpired({ status: "trial", trial_ends_at: running, stripe_subscription_status: null }, now)).toBe(false);
    expect(trialExpired({ status: "trial", trial_ends_at: ended, stripe_subscription_status: "active" }, now)).toBe(false);
    expect(trialExpired({ status: "trial", trial_ends_at: ended, stripe_subscription_status: "trialing" }, now)).toBe(false);
    expect(trialExpired({ status: "active", trial_ends_at: ended, stripe_subscription_status: null }, now)).toBe(false);
    expect(trialExpired({ status: "trial", trial_ends_at: null, stripe_subscription_status: null }, now)).toBe(false);
  });
});

describe("trialLockApplies", () => {
  it("allows reading everything", () => {
    for (const method of ["GET", "HEAD", "OPTIONS"]) expect(trialLockApplies(method, "/jobs")).toBe(false);
  });

  it("allows billing and support changes", () => {
    expect(trialLockApplies("POST", "/billing/upgrade")).toBe(false);
    expect(trialLockApplies("POST", "/billing/portal")).toBe(false);
    expect(trialLockApplies("POST", "/support/tickets")).toBe(false);
  });

  it("blocks other changes", () => {
    for (const [method, path] of [["POST", "/jobs"], ["PATCH", "/bookings/1"], ["DELETE", "/clients/1"], ["PUT", "/settings/logo"], ["POST", "/storage/uploads/request-url"], ["POST", "/team/invite"]]) {
      expect(trialLockApplies(method, path)).toBe(true);
    }
  });
});
