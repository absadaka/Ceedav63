CREATE TABLE IF NOT EXISTS job_reports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
 vehicle_id uuid REFERENCES vehicles(id) ON DELETE SET NULL,
 client_id uuid REFERENCES clients(id) ON DELETE SET NULL,
 technician_id uuid NOT NULL REFERENCES users(id),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','submitted','approved','rejected')),
 version integer NOT NULL DEFAULT 1,
 revision integer NOT NULL DEFAULT 1,
 body jsonb NOT NULL,
 context jsonb NOT NULL,
 report_note_id uuid REFERENCES job_notes(id) ON DELETE SET NULL,
 submitted_at timestamptz, approved_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,job_id), UNIQUE(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS job_report_history (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
 report_id uuid NOT NULL, version integer NOT NULL, revision integer NOT NULL,
 action text NOT NULL, actor_id uuid REFERENCES users(id), actor_name text NOT NULL,
 reason text NOT NULL DEFAULT '', snapshot jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,report_id) REFERENCES job_reports(tenant_id,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS job_report_tasks (
 id uuid NOT NULL, tenant_id uuid NOT NULL, report_id uuid NOT NULL, data jsonb NOT NULL,
 PRIMARY KEY(report_id,id), FOREIGN KEY(tenant_id,report_id) REFERENCES job_reports(tenant_id,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS job_report_materials (LIKE job_report_tasks INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES);
ALTER TABLE job_report_materials DROP CONSTRAINT IF EXISTS job_report_materials_parent;
ALTER TABLE job_report_materials ADD CONSTRAINT job_report_materials_parent FOREIGN KEY(tenant_id,report_id) REFERENCES job_reports(tenant_id,id) ON DELETE CASCADE;
CREATE TABLE IF NOT EXISTS job_report_inspections (LIKE job_report_tasks INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES);
ALTER TABLE job_report_inspections DROP CONSTRAINT IF EXISTS job_report_inspections_parent;
ALTER TABLE job_report_inspections ADD CONSTRAINT job_report_inspections_parent FOREIGN KEY(tenant_id,report_id) REFERENCES job_reports(tenant_id,id) ON DELETE CASCADE;
CREATE TABLE IF NOT EXISTS job_report_findings (LIKE job_report_tasks INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES);
ALTER TABLE job_report_findings DROP CONSTRAINT IF EXISTS job_report_findings_parent;
ALTER TABLE job_report_findings ADD CONSTRAINT job_report_findings_parent FOREIGN KEY(tenant_id,report_id) REFERENCES job_reports(tenant_id,id) ON DELETE CASCADE;
CREATE TABLE IF NOT EXISTS job_report_photos (LIKE job_report_tasks INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES);
ALTER TABLE job_report_photos DROP CONSTRAINT IF EXISTS job_report_photos_parent;
ALTER TABLE job_report_photos ADD CONSTRAINT job_report_photos_parent FOREIGN KEY(tenant_id,report_id) REFERENCES job_reports(tenant_id,id) ON DELETE CASCADE;
CREATE TABLE IF NOT EXISTS job_report_assets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, report_id uuid NOT NULL,
 uploader_id uuid NOT NULL REFERENCES users(id), object_path text NOT NULL, content_type text NOT NULL,
 size integer NOT NULL, confirmed boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,report_id) REFERENCES job_reports(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS job_report_history_lookup ON job_report_history(tenant_id,report_id,created_at);
CREATE INDEX IF NOT EXISTS job_report_assets_lookup ON job_report_assets(tenant_id,report_id);
ALTER TABLE job_reports ALTER CONSTRAINT job_reports_technician_id_fkey DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE job_report_history ALTER CONSTRAINT job_report_history_actor_id_fkey DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE job_report_assets ALTER CONSTRAINT job_report_assets_uploader_id_fkey DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE message_log DROP CONSTRAINT IF EXISTS message_log_document_type_check;
ALTER TABLE message_log ADD CONSTRAINT message_log_document_type_check CHECK (document_type IN ('invoice','quotation','job_report'));
-- Custom session auth is enforced in the API; deny Supabase anon/authenticated direct
-- access. Non-bypass application roles must set the transaction-local tenant context.
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['job_reports','job_report_history','job_report_tasks','job_report_materials','job_report_inspections','job_report_findings','job_report_photos','job_report_assets'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('DROP POLICY IF EXISTS report_tenant_isolation ON %I',t);
  EXECUTE format('CREATE POLICY report_tenant_isolation ON %I USING (tenant_id::text = current_setting(''app.tenant_id'',true)) WITH CHECK (tenant_id::text = current_setting(''app.tenant_id'',true))',t);
  EXECUTE format('REVOKE ALL ON %I FROM PUBLIC',t);
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE format('REVOKE ALL ON %I FROM anon',t); END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE format('REVOKE ALL ON %I FROM authenticated',t); END IF;
 END LOOP;
END $$;
