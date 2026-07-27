ALTER TABLE invoices
  ADD CONSTRAINT invoices_tenant_seq_uq UNIQUE (tenant_id, seq);
--> statement-breakpoint
ALTER TABLE quotations
  ADD CONSTRAINT quotations_tenant_seq_uq UNIQUE (tenant_id, seq);
