-- Supabase: apply explicitly after reviewing the diff. Never run at startup.
-- Works for a missing table and preserves counts from the original timestamptz
-- version. The caller must run this whole file in one transaction.
CREATE TABLE IF NOT EXISTS monthly_job_usage (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  month_start date NOT NULL,
  jobs_created integer NOT NULL DEFAULT 0 CHECK (jobs_created >= 0),
  PRIMARY KEY (tenant_id, month_start)
);

DO $$
BEGIN
  LOCK TABLE monthly_job_usage IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='monthly_job_usage'
      AND column_name='month_start' AND data_type='timestamp with time zone'
  ) THEN
    -- Resolve each instant to the workshop's calendar month, not the session's
    -- timezone (e.g. Oct 31 20:00 UTC is Nov 1 in Dubai).
    CREATE TEMP TABLE normalized_job_usage ON COMMIT DROP AS
      SELECT u.tenant_id,
        date_trunc('month', u.month_start AT TIME ZONE t.timezone)::date AS month_start,
        sum(u.jobs_created)::integer AS jobs_created
      FROM monthly_job_usage u JOIN tenants t ON t.id=u.tenant_id
      GROUP BY u.tenant_id, date_trunc('month', u.month_start AT TIME ZONE t.timezone)::date;
    DELETE FROM monthly_job_usage;
    ALTER TABLE monthly_job_usage ALTER COLUMN month_start TYPE date
      USING month_start::date;
    INSERT INTO monthly_job_usage SELECT * FROM normalized_job_usage;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS monthly_job_usage_tenant_month_unique
  ON monthly_job_usage (tenant_id, month_start);
