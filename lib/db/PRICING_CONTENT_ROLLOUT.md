# Pricing editor rollout

The shared-feature and Enterprise-feature editor uses the `pricing_content` table.
Development has migration `migrations/0014_pricing_content.sql` applied.
The same migration was applied to the external production Supabase database on
2026-11-21 with the user's explicit authorization, after a missing-table error.
Only the table was created; no plan data was changed or copied from development.
Replit publishing does not migrate that external database. Other production
databases require this migration to be applied by an authorized operator.

Production preflight: the authorized `0014` statement has now been run against the
confirmed external production target. The table already existed at execution
and its existing content was preserved. Catalog and tenant billing records were
verified unchanged by the migration transaction. Do not copy development content
over the live row.

The migration adds one table only; it does not change prices, tenants or subscriptions.
An absent content row uses legacy plan feature lists until an administrator first saves
the dedicated editor. An explicitly empty list stays empty.

Catalog prices are still edited in Plans. These marketing prices do not update
existing Stripe price objects or change existing customer subscriptions.
