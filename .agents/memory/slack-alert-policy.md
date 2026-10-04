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

**How to apply:** Compare Slack auth.test and message authorship with the intended recipient. Prefer a separate bot sender for automated notification testing. Do not claim to have verified device sounds, pause/DND state, or OS permissions when they are inaccessible; a missing optional read scope is not evidence that DND is enabled.

The user approved a separate, workspace-owned CEEDA bot for outbound alerts. Retain the existing personal-account connector for authorized workspace reads and administration.

**Why:** Replit's standard Slack connector deliberately uses the installing user's OAuth grant; its internal bot fallback cannot be selected by application code. The approved alternative is the user's own Slack app, not replacing or reconnecting the working personal connection.

**How to apply:** Give the custom bot only message-sending permission and membership in the six private event channels. Verify bot identity, workspace, and access before switching the active sender. Once bot mode is selected, keep failures queued rather than silently falling back to the recipient's personal account.

A new website visitor means a first anonymous browser visit, not every page view and not a verified unique person. Do not invent a name for an anonymous visitor.

**Why:** Anonymous browsing does not establish customer identity, and alerts on every refresh would produce unnecessary noise.

**How to apply:** Preserve deduplication across refreshes and public-page navigation. Clearing cookies or using another browser/device can produce a new anonymous visitor. Respect browser privacy opt-outs.