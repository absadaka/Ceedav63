import assert from "node:assert/strict";
import { test } from "node:test";
import { billingStatus } from "../src/lib/billingStatus";

test("active Stripe state overrides an expired legacy trial", () => {
  const status = billingStatus({
    status: "trial", trial_ends_at: "2026-03-29", stripe_subscription_status: "active",
    stripe_current_period_end: "2027-01-01",
  }, Date.parse("2026-11-28"));
  assert.equal(status.label, "Active");
  assert.equal(status.trialEnd, null);
  assert.equal(status.periodEnd, "2027-01-01");
  assert.equal(status.periodLabel, "Renews on");
});
test("an expired trial is not presented as a future trial end", () => {
  const status = billingStatus({ status: "trial", trial_ends_at: "2026-03-29" }, Date.parse("2026-11-28"));
  assert.equal(status.label, "Trial expired");
  assert.equal(status.trialEnd, null);
});
test("missing billing data does not invent a trial", () => {
  assert.equal(billingStatus({}).label, "Status unavailable");
});
test("subscription failures take precedence over workshop status", () => {
  assert.equal(billingStatus({ status: "active", stripe_subscription_status: "past_due" }).label, "Payment overdue");
  assert.equal(billingStatus({ status: "trial", stripe_subscription_status: "incomplete" }).trialEnd, null);
});
test("scheduled cancellation shows the end date without a renewal promise", () => {
  const status = billingStatus({ stripe_subscription_status: "active", stripe_cancel_at_period_end: true, stripe_current_period_end: "2027-01-01" });
  assert.equal(status.periodLabel, "Cancels on");
  assert.equal(status.periodEnd, "2027-01-01");
});
