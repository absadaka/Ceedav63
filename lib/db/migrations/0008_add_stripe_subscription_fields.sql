ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS stripe_subscription_status text,
  ADD COLUMN IF NOT EXISTS stripe_cancel_at_period_end boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS stripe_current_period_end timestamptz;

ALTER TABLE plan_catalog
  ADD COLUMN IF NOT EXISTS stripe_monthly_price_id text,
  ADD COLUMN IF NOT EXISTS stripe_annual_price_id text,
  ADD COLUMN IF NOT EXISTS stripe_currency text NOT NULL DEFAULT 'usd';