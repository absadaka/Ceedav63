type BillingTenant = {
  status?: string | null;
  stripe_subscription_status?: string | null;
  stripe_cancel_at_period_end?: boolean;
  stripe_current_period_end?: string | null;
  trial_ends_at?: string | null;
};

export class BillingRequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export function billingAccessError(error: unknown): boolean {
  return error instanceof BillingRequestError && [401, 403].includes(error.status);
}
export function retryBillingRequest(failureCount: number, error: Error): boolean {
  return !billingAccessError(error) && failureCount < 1;
}

/** Subscription state takes precedence over legacy workshop trial fields. */
export function billingStatus(tenant: BillingTenant, now = Date.now()) {
  const subscription = tenant.stripe_subscription_status;
  const trialEnd = tenant.trial_ends_at;
  const trialExpired = !!trialEnd && new Date(trialEnd).getTime() <= now;
  const status = subscription === "trialing"
    ? (trialExpired ? "trial_expired" : "trial")
    : subscription || (tenant.status === "trial" && trialExpired ? "trial_expired" : tenant.status) || "unknown";
  const labels: Record<string, string> = {
    active: "Active", trial: "Trial", trial_expired: "Trial expired",
    past_due: "Payment overdue", unpaid: "Unpaid", canceled: "Cancelled",
    cancelled: "Cancelled", incomplete: "Payment incomplete",
    incomplete_expired: "Payment expired", paused: "Paused", suspended: "Suspended",
    unknown: "Status unavailable",
  };
  const periodEnd = tenant.stripe_current_period_end;
  return {
    status,
    label: labels[status] ?? status.replaceAll("_", " "),
    trialEnd: status === "trial" ? trialEnd : null,
    periodEnd: subscription === "active" ? periodEnd : null,
    periodLabel: tenant.stripe_cancel_at_period_end ? "Cancels on" : "Renews on",
  };
}
