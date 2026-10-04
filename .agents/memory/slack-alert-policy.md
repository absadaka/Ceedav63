---
name: Slack alert policy
description: CEEDA production notification privacy and first-visitor semantics
---

CEEDA event notifications belong in six separate **private** Slack channels and must be production-only.

**Why:** The user confirmed private channels because alerts contain customer details; the requested integration is for production activity, not preview/test activity.

**How to apply:** Keep website visitors, new subscriptions, support cases, demo requests, successful payments and failed payments separate. Include relevant known customer and event details, but not credentials or full card data. Clearly label any intentional setup test.

A new website visitor means a first anonymous browser visit, not every page view and not a verified unique person. Do not invent a name for an anonymous visitor.

**Why:** Anonymous browsing does not establish customer identity, and alerts on every refresh would produce unnecessary noise.

**How to apply:** Preserve deduplication across refreshes and public-page navigation. Clearing cookies or using another browser/device can produce a new anonymous visitor. Respect browser privacy opt-outs.