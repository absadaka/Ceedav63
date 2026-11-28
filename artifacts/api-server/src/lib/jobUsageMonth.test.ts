import { describe, expect, it } from "vitest";
import { jobUsageMonth } from "./jobUsageMonth";
import { subscriptionTrialEnd } from "./subscriptionTrial";

describe("calendar month usage keys", () => {
  it("uses November at 00:30 Dubai even when UTC is in October", () => {
    const instant = new Date("2026-11-01T00:30:00+04:00");
    expect(jobUsageMonth("Asia/Dubai", instant)).toBe("2026-11-01");
    expect(jobUsageMonth("UTC", instant)).toBe("2026-10-01");
  });
  it("handles both sides of the local boundary and year rollover", () => {
    expect(jobUsageMonth("Asia/Dubai", new Date("2026-10-31T19:59:59Z"))).toBe("2026-10-01");
    expect(jobUsageMonth("Asia/Dubai", new Date("2026-10-31T20:00:00Z"))).toBe("2026-11-01");
    expect(jobUsageMonth("Asia/Dubai", new Date("2026-12-31T20:00:00Z"))).toBe("2027-01-01");
  });
  it("handles a negative offset and daylight saving", () => {
    expect(jobUsageMonth("America/New_York", new Date("2026-11-01T00:30:00Z"))).toBe("2026-10-01");
    expect(jobUsageMonth("America/New_York", new Date("2026-11-01T04:30:00Z"))).toBe("2026-11-01");
    expect(jobUsageMonth("America/New_York", new Date("2026-12-01T04:30:00Z"))).toBe("2026-11-01");
  });
});

describe("subscription trial deadline", () => {
  const now = new Date("2026-11-01T00:00:00Z");
  const trial_ends_at = new Date("2026-11-15T00:00:00Z");
  it("passes the remaining 14-day trial without restarting it", () => {
    expect(subscriptionTrialEnd({ status: "trial", trial_ends_at }, now)).toBe(trial_ends_at.getTime() / 1000);
    expect(subscriptionTrialEnd({ status: "trial", trial_ends_at }, new Date("2026-11-05"))).toBe(trial_ends_at.getTime() / 1000);
  });
  it("does not grant a fresh trial to expired or active accounts", () => {
    expect(subscriptionTrialEnd({ status: "trial", trial_ends_at }, new Date("2026-11-16"))).toBeUndefined();
    expect(subscriptionTrialEnd({ status: "active", trial_ends_at }, now)).toBeUndefined();
    expect(subscriptionTrialEnd({ status: "trial", trial_ends_at: null }, now)).toBeUndefined();
  });
});
