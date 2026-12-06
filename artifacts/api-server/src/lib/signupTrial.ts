/** Signup ranges are metadata, not exact headcounts or fabricated team members. */
export const SIGNUP_TEAM_SIZES = ["independent", "2_5", "6_10", "11_20", "20_plus"] as const;
export const SIGNUP_TRIAL_DAYS = 7;

export function signupTrialDeadline(now = new Date()): Date {
  return new Date(now.getTime() + SIGNUP_TRIAL_DAYS * 24 * 60 * 60 * 1000);
}

type TrialPlan = {
  plan_key: string;
  monthly_price: string | number | null;
  monthly_job_limit: number | null;
  sort_order: number;
};

/** Prefer full-access trials, using catalog capabilities rather than a plan key. */
export function defaultSignupPlan(plans: TrialPlan[]): TrialPlan | undefined {
  const paid = plans.filter(p => p.monthly_price != null && Number(p.monthly_price) > 0)
    .sort((a, b) => a.sort_order - b.sort_order || a.plan_key.localeCompare(b.plan_key));
  return paid.find(p => p.monthly_job_limit === null) ?? paid[0];
}
