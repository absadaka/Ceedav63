-- Add Google OAuth identity column to users table
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "google_id" text UNIQUE;

CREATE INDEX IF NOT EXISTS "users_google_id_idx" ON "users"("google_id");
