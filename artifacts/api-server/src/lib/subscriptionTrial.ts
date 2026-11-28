/** Preserve the original trial deadline. Repeated checkout must not restart it. */
export function subscriptionTrialEnd(
  tenant: { status: string; trial_ends_at: Date | null },
  now = new Date(),
): number | undefined {
  if (tenant.status !== "trial" || !tenant.trial_ends_at) return undefined;
  const end = Math.floor(tenant.trial_ends_at.getTime() / 1000);
  return end > Math.floor(now.getTime() / 1000) + 60 ? end : undefined;
}
