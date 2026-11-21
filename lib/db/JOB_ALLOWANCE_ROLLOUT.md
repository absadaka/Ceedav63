# Starter job allowance

Apply `migrations/0015_monthly_job_usage.sql` to the external production Supabase
database with authorization before publishing this feature. It is already applied
in development. Publishing does not migrate external Supabase databases.

Calendar months use each workshop's saved timezone. All newly created job records,
including Job Cards, Express, conversions and comebacks, consume the allowance.
Existing jobs remain accessible. Cancelled or deleted jobs do not refund usage
recorded by this feature; transactions that fail do not consume usage.
The first reservation seeds usage from jobs already created that month.

Professional must have real Stripe monthly/annual price IDs configured in the plan
catalog. The billing portal upgrade uses immediate proration invoicing.
Only an active subscription whose latest paid invoice contains its current catalog
price grants the paid plan. Checkout redirects and metadata are not payment proof.
The existing testing environment intentionally disables external Stripe payments;
tests use isolated fixtures and simulated Stripe responses without charging customers.

The pricing editor separately requires `0014_pricing_content.sql`.
