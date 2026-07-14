ALTER TABLE plan_catalog
  ADD COLUMN IF NOT EXISTS is_trial boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS visible_countries text[] NOT NULL DEFAULT '{}';
