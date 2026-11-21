CREATE TABLE IF NOT EXISTS monthly_job_usage (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  month_start timestamptz NOT NULL,
  jobs_created integer NOT NULL DEFAULT 0 CHECK (jobs_created >= 0),
  PRIMARY KEY (tenant_id, month_start)
);
