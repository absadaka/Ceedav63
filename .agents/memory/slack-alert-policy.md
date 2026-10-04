---
name: Slack alert policy
description: CEEDA production notification privacy and first-visitor semantics
---

CEEDA event notifications belong in six separate **private** Slack channels and must be production-only.

**Why:** The user confirmed private channels because alerts contain customer details; the requested integration is for production activity, not preview/test activity.

**How to apply:** Keep website visitors, new subscriptions, support cases, demo requests, successful payments and failed payments separate. Include relevant known customer and event details, but not credentials or full card data. Clearly label any intentional setup test.

Every one of the six event alerts must explicitly mention the configured platform admin in Slack.

**Why:** The user wants a personal Slack notification for each incoming event, not just a message in the channel.

**How to apply:** Use a trusted Slack user-ID mention, not a display-name string. Keep customer-supplied text inert so it cannot trigger other user, channel, or everyone mentions. Slack delivery is verifiable; the recipient's device notification settings are not.

A new website visitor means a first anonymous browser visit, not every page view and not a verified unique person. Do not invent a name for an anonymous visitor.

**Why:** Anonymous browsing does not establish customer identity, and alerts on every refresh would produce unnecessary noise.

**How to apply:** Preserve deduplication across refreshes and public-page navigation. Clearing cookies or using another browser/device can produce a new anonymous visitor. Respect browser privacy opt-outs.