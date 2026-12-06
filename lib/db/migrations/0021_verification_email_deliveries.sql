CREATE TABLE IF NOT EXISTS verification_email_deliveries (
  id uuid PRIMARY KEY REFERENCES email_verification_tokens(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  environment text NOT NULL CHECK (environment IN ('production', 'development')),
  recipient text NOT NULL,
  user_name text NOT NULL,
  tenant_id uuid,
  shop_name text NOT NULL,
  verify_base_url text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'cancelled', 'expired')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS verification_email_due_idx
  ON verification_email_deliveries(environment, status, next_attempt_at);
