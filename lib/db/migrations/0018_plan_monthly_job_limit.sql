-- External Supabase: explicit authorized rollout only, in one transaction.
-- NULL means the plan has no monthly job limit.
ALTER TABLE plan_catalog ADD COLUMN IF NOT EXISTS monthly_job_limit integer;
DO $$ BEGIN
  ALTER TABLE plan_catalog ADD CONSTRAINT plan_catalog_monthly_job_limit_positive
    CHECK (monthly_job_limit IS NULL OR monthly_job_limit > 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Starter plans (current and legacy keys) keep the 30-jobs-per-month allowance.
UPDATE plan_catalog SET monthly_job_limit = 30, updated_at = now()
WHERE plan_key IN ('starter', 'ceeda') AND monthly_job_limit IS NULL;

-- Express now has three stages.
UPDATE plan_catalog
SET features = (SELECT jsonb_agg(regexp_replace(f, '^Express (Jobs|Cards) \(4 stages\)$', 'Express Jobs (3 stages)')) FROM jsonb_array_elements_text(features) f),
    updated_at = now()
WHERE features::text ~ 'Express (Jobs|Cards) \(4 stages\)';
