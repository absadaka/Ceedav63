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

When troubleshooting missing notifications, verify the sender identity as well as the mention recipient. A successful self-authored mention is not a valid test of an incoming device notification.

**Why:** The user reported no notifications or sound even after Slack accepted and rendered a real mention. Inspection showed the connected transport posted as the same personal Slack account being mentioned, not a separate bot.

**How to apply:** Compare Slack auth.test and message authorship with the intended recipient. A separate bot can distinguish an incoming-notification test from a self-authored mention, but do not change the chosen sender without user approval. Do not claim to have verified device sounds, pause/DND state, or OS permissions when they are inaccessible; a missing optional read scope is not evidence that DND is enabled.

The user wants to keep the original platform admin account as the outbound sender, with the existing channels and admin mentions unchanged. Do not switch to the company information account or require a custom bot.

**Why:** After considering a custom bot and the company information account, the user reversed the sender-change request and explicitly asked to keep the original admin sender.

**How to apply:** Verify the connector's auth.test identity, not just a display name or integration label. If a reconnect authorizes another account, do not send setup tests from it or claim the original sender is restored. Preserve admin mentions and all six destinations. Slack delivery is not proof that self-authored alerts produced device notifications.

A new website visitor means a first anonymous browser visit, not every page view and not a verified unique person. Do not invent a name for an anonymous visitor.

**Why:** Anonymous browsing does not establish customer identity, and alerts on every refresh would produce unnecessary noise.

**How to apply:** Preserve deduplication across refreshes and public-page navigation. Clearing cookies or using another browser/device can produce a new anonymous visitor. Respect browser privacy opt-outs.