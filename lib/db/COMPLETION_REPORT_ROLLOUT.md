# Completion report database rollout

The completion report feature was built and tested against the separate development Supabase database.
Production has **not** been migrated.

Before publishing this feature:

1. Confirm the target external Supabase production project and obtain authorization to apply the additive migration.
2. Inspect migration history. Apply `migrations/0013_completion_reports.sql` using the project's existing external-database migration process; do not blindly replay older migrations against a live database. The SQL is idempotent, creates eight report tables and tenant policies, and extends the existing message-log document-type check to `job_report`.
3. Verify the new tables, policies and message-log constraint before publishing the matching application code. Replit Publish does not migrate this external Supabase database.
4. Ensure deployment includes `artifacts/api-server/dist/assets/fonts` (the build script copies the licensed fonts) and existing private App Storage and email configuration.
5. Verify with an authorized production test job. Do not send customer emails without approval. Testing deliberately returns `outgoing_email_disabled_in_testing`.

No AI integration is required for completion reports. Voice and AI are excluded.

## Tests

- `pnpm --filter @workspace/api-server exec vitest run src/lib/completionReportSchema.test.ts`
- `pnpm --filter @workspace/api-server exec tsx src/lib/completionReports.integration.ts`
- `RUN_REPORT_BROWSER=1 pnpm --filter @workspace/api-server exec tsx src/lib/completionReports.integration.ts`

The integration test requires the development database and private App Storage. It creates isolated fictional workshop records, authenticates through real session middleware, and cleans its data/media afterward. The browser option also requires the web/API workflows and Chromium. No production customer emails are sent.
