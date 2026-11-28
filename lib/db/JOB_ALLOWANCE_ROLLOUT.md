# Starter job allowance

The user-authorized `migrations/0016_job_usage_calendar_month.sql` repair has been
applied in ONE transaction to the external production Supabase database. Before
the write, isolation from development and the missing usage table were confirmed.
After commit, the DATE month key, composite primary key, tenant foreign key and
nonnegative count constraint were verified. No customer records or subscriptions
were changed. The corrected application code still needs to be published.
Publishing does not migrate external Supabase databases.

This migration creates a missing table or converts the original timestamptz key
to a DATE key, using each tenant's timezone to preserve the calendar month.
It retains accumulated counts, consolidates duplicate calendar-month rows, and
enforces a unique (tenant_id, month_start) key. It locks the table while converting.
Do not apply the original timestamp migration alone for the corrected code.

Calendar months use each workshop's saved timezone. All newly created job records,
including Job Cards, Express, conversions and comebacks, consume the allowance.
Existing jobs remain accessible. Cancelled or deleted jobs do not refund usage
recorded by this feature; transactions that fail do not consume usage.
The first reservation seeds usage from jobs already created that month.

Professional must have real Stripe monthly/annual price IDs configured in the plan
catalog. The billing portal upgrade uses immediate proration invoicing.
Only an active subscription whose latest paid invoice contains its current catalog
price grants the paid plan. Checkout redirects and metadata are not payment proof.
The testing environment permits only Stripe TEST credentials; live keys are
rejected. It requires test-mode catalog price IDs and a reachable signed webhook
to complete real hosted checkout tests. Existing trial deadlines are preserved;
opening checkout cannot restart a trial or grant a paid entitlement.

Tracking updates run in a savepoint inside the job-creation transaction. An
operational tracking failure rolls back the savepoint and logs server-side;
paid/unlimited plans and valid trials can continue. A Starter limit violation
still blocks normally. Other Starter tracking failures return a friendly 503.
Counts can be reconstructed from retained jobs after an outage, but jobs deleted
before tracking recovers cannot be reconstructed from retained rows alone.

The pricing editor separately requires `0014_pricing_content.sql`.
