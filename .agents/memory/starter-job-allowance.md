---
name: Starter monthly job allowance
description: Starter permits 30 jobs per month and requires paid upgrade to unlock unlimited creation.
---
Starter permits creation of the 30th job in a month, then blocks further creation and asks for an upgrade. Unlimited creation unlocks only after the upgrade is paid.

**Why:** The user explicitly requested an enforced monthly allowance, not only pricing-page wording.

**How to apply:** Keep existing jobs accessible. Treat payment confirmation as server-owned; a plan selection or successful checkout redirect alone must never unlock unlimited creation.

An already-selected Stripe price and an already-paid CEEDA plan are different states.

**Why:** Stripe can hold the target price during a trial or before payment, and rejects a hosted upgrade confirmation when the price and quantity would not change. Treating that rejection as either a payment failure or proof of paid access is incorrect.

**How to apply:** Recover matching-price requests without creating another subscription or changing the trial. Reconcile entitlements from verified current invoice/payment evidence, explain unpaid or trial states, and cover both genuine price changes and matching-price retries in tests.

New workshop signups receive one seven-day trial without choosing Starter or Professional.

**Why:** On December 6, 2026 the user replaced the earlier equal fourteen-day trial requirement with a seven-day, pricing-free signup for new workshops only.

**How to apply:** Preserve all existing promised trial deadlines. Keep pricing copy and new-signup trial duration consistent. Do not restart or extend trials when selecting a plan. See trial-expiry-lock.md.

The allowance is data, not code: each plan's monthly job limit lives in the plan catalog (empty = unlimited), and "the upgrade plan" is whichever active plan has no limit and a price.

**Why:** Production plan keys differ from the code's original names (Starter is stored under a different key), so hard-coded plan names made billing claim Starter had no limit.

**How to apply:** Never compare plan keys to decide limits or upgrade targets. When creating Stripe prices, also update the catalog's price IDs in production; Stripe products/prices and catalog rows must stay in step.
