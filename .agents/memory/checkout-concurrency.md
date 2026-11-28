---
name: Checkout concurrency
description: Why tenant request serialization alone cannot prevent duplicate subscriptions.
---
Tenant-scoped request locks must be combined with Stripe-side state checks. A customer can finish payment on an existing hosted checkout while the API is considering a replacement.

**Why:** Stripe's hosted payment flow does not acquire the application's database lock, and subscription webhooks can arrive after the next checkout request. Serializing application requests alone leaves that independent race open.

**How to apply:** Check hosted session state before checking Stripe subscriptions. Reuse an eligible open link, and require successful expiration of any replaced link before creating another. Treat expiration failures and completed sessions still processing as reasons not to create a new checkout. Avoid time-bucket idempotency alone: a payable session can survive across bucket boundaries.
