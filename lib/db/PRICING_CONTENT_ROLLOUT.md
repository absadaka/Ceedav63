# Pricing editor rollout

The shared-feature and Enterprise-feature editor uses the `pricing_content` table.
Development has migration `migrations/0014_pricing_content.sql` applied.
The external production Supabase database must have this migration applied by an
authorized operator before publishing this code. Replit publishing does not migrate
that external database. No production changes have been applied by this feature.

The migration adds one table only; it does not change prices, tenants or subscriptions.
An absent content row uses legacy plan feature lists until an administrator first saves
the dedicated editor. An explicitly empty list stays empty.

Catalog prices are still edited in Plans. These marketing prices do not update
existing Stripe price objects or change existing customer subscriptions.
