-- External Supabase: explicit authorized rollout only, in one transaction.
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_active_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_change_required boolean NOT NULL DEFAULT false;

-- Legacy named invitations created users with emailed temporary passwords.
-- Only flag identifiable pending invitation/account pairs without subsequent
-- password-reset evidence. Never infer temporary credentials from password hashes.
UPDATE users u SET password_change_required = true
WHERE u.tenant_id IS NOT NULL AND u.deleted_at IS NULL
AND EXISTS (
  SELECT 1 FROM user_invites i
  WHERE i.tenant_id=u.tenant_id AND lower(i.email)=lower(u.email)
    AND i.status='pending' AND i.token_hash NOT LIKE 'v2:%'
    AND NOT EXISTS (
      SELECT 1 FROM password_reset_tokens p WHERE p.user_id=u.id
        AND p.used_at >= i.created_at
    )
);
UPDATE sessions SET expires_at=now()
WHERE user_id IN (SELECT id FROM users WHERE password_change_required=true);
