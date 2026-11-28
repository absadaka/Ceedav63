# Secure workshop account rollout

Production is an external Supabase database. Publishing does not apply this
migration. No production schema/data writes or real invitation emails were made
while implementing this task.

## Approval required before production

1. Review `migrations/0017_secure_workshop_invites.sql` and authorize the production
   migration separately. Confirm production and development target distinct
   projects before writing.
2. Apply the whole migration in one transaction, with bounded lock/statement
   timeouts, before publishing the corrected API and web app.
3. Verify the two added user columns and the expected legacy invitation cohort,
   then publish and check a controlled workshop's invitation, login, account,
   logout and team flows. Do not email real customers for a smoke test.

## Legacy account transition

The old named-invite flow created both a user with an emailed password and a
pending invitation. Such pending invitation/account pairs are flagged for secure
password setup unless there is a completed password reset after that invitation.
The migration does not guess which password hash represents a temporary password.
It does not reset owners or unrelated users merely because they are unverified.
Sessions belonging to flagged accounts expire at migration time.

A flagged person who knows the old password receives only a short-lived password
setup challenge, never a workshop session. They must choose a different password.
They may also use the normal emailed password reset. Revoked/suspended accounts
cannot use either flow to regain access.

Legacy raw-token invitation links are not accepted as secure v2 links. For an old
pending invitation that has no user, revoke it and invite again. New links store
only a `v2:`-prefixed SHA-256 token hash, expire after seven days, and are consumed
atomically with password setup. Completing setup does not create a login session.

## Permissions and activity

Admins retain workshop-wide job management access. Technicians see assigned Job
Cards/Express and read-only personal completion history, not bookings, prices,
quotations, invoices or customer contacts. Billing, including usage, is owner-only.
Self role/status/removal and changes to protected owner/admin rows are guarded
on the server. A security-relevant team mutation revokes the target's sessions.

The assigned report technician may edit/upload/resubmit their own explicitly
rejected report while the job remains Work Done. This correction exception does
not rewind stages or restart timers, and never applies to reassigned jobs or
ordinary historical drafts/amendments.

Session revocation is checked against shared storage on each protected request
instead of trusting a process-local session cache across autoscale instances.
Tenant/user caches remain for hot reads; login updates both last-login/activity.
Ordinary activity writes are bounded to once per session per minute, with a
database timestamp guard and a bounded in-process throttle.

Both team screens deduplicate invitation/member pairs and use the same status.
Accepted invitees stay Pending until first successful login; inactive accounts
display Suspended. Both screens refresh every fifteen seconds, on focus and
after mutations; the inviter's cached list is updated immediately.

Production verification and invitation links use https://www.getceeda.com.
Preview uses its own development host so tokens do not cross database boundaries.
Existing unverified accounts remain usable and show Unverified with resend.

## Verification commands

```sh
pnpm --filter @workspace/api-server exec vitest run src/lib/workshopAccess.integration.test.ts
RUN_ACCESS_BROWSER=1 pnpm --filter @workspace/api-server exec vitest run src/lib/workshopAccess.integration.test.ts
```

These use isolated fictional development fixtures and stub outgoing email.
The browser branch additionally uses the running preview API and web workflows.
