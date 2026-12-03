---
name: Expired trial lockout
description: What a workshop can do after its 14-day trial ends unpaid, and how existing expired shops were handled.
---
After the trial ends without an active/trialing Stripe subscription, the workshop is view-only: reads allowed, writes blocked except Billing and Support. Paying unlocks it.

**Why:** The user decided (Dec 3, 2026) that "after 14 days, the customer can't do much unless they pay", chose view-only plus Billing over billing-only, and chose to lock already-expired production workshops immediately on publish (including an active one with ongoing jobs).

**How to apply:** Only workshops with trial status are affected; manually activated workshops are not. Any new write route an unpaid shop must keep (e.g. paying, contacting support) needs adding to the allowed list. The server must confirm against the database before refusing, so a payment on another instance is not blocked by a stale cache.
