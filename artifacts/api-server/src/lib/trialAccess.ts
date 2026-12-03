/**
 * Expired-trial lockout: once a workshop's free trial ends without a paid
 * subscription, it keeps read access (to see its data) but cannot change
 * anything except billing and support until it subscribes.
 */

export const TRIAL_EXPIRED_CODE = "trial_expired";
export const TRIAL_EXPIRED_MESSAGE =
  "Your free trial has ended. Choose a plan in Billing to keep working. Your existing data is still available to view.";

type TrialFields = {
  status: string;
  trial_ends_at: Date | string | null;
  stripe_subscription_status: string | null;
};

/** A subscription Stripe is still honouring (paid, or in its trial before the first charge). */
const OPEN_SUBSCRIPTION = new Set(["active", "trialing"]);

export function trialExpired(tenant: TrialFields, now = new Date()): boolean {
  if (tenant.status !== "trial" || !tenant.trial_ends_at) return false;
  if (tenant.stripe_subscription_status && OPEN_SUBSCRIPTION.has(tenant.stripe_subscription_status)) return false;
  return new Date(tenant.trial_ends_at).getTime() <= now.getTime();
}

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
/** Paths (relative to /api) an expired workshop may still write to. */
const ALLOWED_WRITE_PREFIXES = ["/billing/", "/support/"];

export function trialLockApplies(method: string, path: string): boolean {
  if (READ_METHODS.has(method.toUpperCase())) return false;
  return !ALLOWED_WRITE_PREFIXES.some((prefix) => path.startsWith(prefix));
}
