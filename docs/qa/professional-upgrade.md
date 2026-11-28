# Professional upgrade — release and acceptance

## Scope

Professional activation, owner checkout, payment-webhook entitlement and accurate
billing status only. Monthly allowances, job-limit enforcement and their schema
are outside this change. Do not publish until the user has tested one real upgrade.

## Live configuration

The existing external production Supabase target was confirmed before the
authorized update. Only Professional's activation flag and update timestamp were
changed. Its existing price mapping was checked against the app's actual Stripe
account, not inferred from development:

- Monthly: `price_1UA0LtBDJv2d2P1oJDhjNgUp`, USD 99 each month.
- Annual: `price_1UA0LtBDJv2d2P1ocddKrAlt`, USD 1,068 each year
  (USD 89/month equivalent).
- Both Stripe prices and their CEEDA Professional product were live and active.
- The live public plans endpoint confirmed Professional is available with both
  prices configured.
- The enabled live webhook points to
  `https://www.ceeda.me/api/stripe/webhook` and includes checkout completion,
  asynchronous successful payment, subscription changes and `invoice.paid`.
- An unsigned request to that endpoint returned 400, rather than being accepted.

No existing subscriptions, tenant billing records, job limits or development
catalog rows were changed or copied. No payment was taken by the agent.

## Code prepared, not published

The billing page prioritizes Stripe subscription status over legacy workshop
trial fields, distinguishes an expired trial from a future trial end, and shows
renewal or cancellation dates for active subscriptions. It uses explicit errors
rather than inventing a Starter trial when settings cannot be loaded.

After checkout it polls authenticated server settings every two seconds.
Professional plus an active subscription clears the pending indicator and
refreshes invoice/usage displays. A redirect alone never marks payment successful.
The upgrade controls no longer depend on a successful usage fetch. Existing
subscribers use the Stripe-hosted subscription-change confirmation instead of
creating a second subscription.

Preview live payments remain blocked; the main project's separate test-mode
Stripe flow is preserved. UI fixes in this branch are not yet on the live site;
activating the live catalog does not deploy them.

## Verification

Passed:

```sh
pnpm --filter @workspace/api-server exec vitest run src/routes/billing.upgrade.test.ts
pnpm --filter @workspace/web-app exec tsx --test tests/billing-status.test.ts
node artifacts/web-app/tests/billing-upgrade.browser.test.mjs
```

The API tests use the actual checkout route and signed-webhook handler with an
isolated Stripe client and in-memory database fixture. They cover owner access,
configured monthly/annual price selection, paid checkout, invoice-first delivery,
replay, delayed payment, invalid signatures, another customer's subscription, and
rejection of unpaid/current-price-mismatched/pending entitlements.

The real-browser test uses browser-only responses and no real customer records.
It covers the expired-trial label, Upgrade to a hosted checkout destination,
untrusted success redirects, server-confirmed Professional/Active, renewal date,
reload persistence, explicit load errors and an unavailable usage endpoint.

Full web/API type checks still report unrelated existing errors (including tenant
layout/dashboard and blog integration checks). No errors were reported for the
changed billing files. The production web build passed with the artifact's port
and base path supplied.

## User's real-payment acceptance

1. Sign in as the intended workshop owner on the existing live site:
   `https://www.ceeda.me/settings/billing`.
2. Choose Professional and the intended interval. Confirm the Stripe-hosted page
   shows USD 99 monthly or USD 1,068 annually before paying.
3. The user completes one real payment themselves. Do not charge a customer or
   use a test card on the live checkout.
4. Confirm Stripe delivered a paid event successfully, then read the workshop's
   server billing fields: Professional, active subscription, recorded subscription
   ID/period and cleared legacy trial end. Do not manually mark the plan paid.
5. Confirm the billing page reflects the paid plan. The staged improvements cannot
   be judged on the live site until a later authorized release.
6. If payment fails, webhook delivery fails or the plan remains unchanged, stop
   and investigate. Do not request another payment as a debugging shortcut.
7. Keep publishing on hold until the user confirms their real test and separately
   approves release. Merging this work is not permission to publish.
