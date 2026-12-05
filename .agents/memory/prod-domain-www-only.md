---
name: Canonical production domain
description: User now wants ceeda.me browser visits redirected to getceeda.com
---

The user changed the preferred website domain to `https://getceeda.com` and requested that typing `ceeda.me` takes visitors there, preserving paths and query strings. Keep both old domains connected to serve redirects.

**Why:** Explicit user request on 2026-11-08 supersedes the previous www.ceeda.me preference. Deployment metadata can still name www.ceeda.me as primary; that is not the user's preferred destination.

**How to apply:** Use getceeda.com for website canonical URLs. Keep preview local. Do not blindly redirect API POSTs, webhooks or OAuth callbacks: these can have provider-registered URLs and host-bound state. Check integrations separately before changing those. Domain cookies/storage do not transfer, so visitors may need to sign in again. Confirm current connected domains with deployment metadata rather than assuming DNS or TLS works.

Google OAuth initiation must run on the registered callback origin before setting its host-only state cookie. Preserve the provider-registered callback URL when changing the website domain; do not weaken browser binding or broaden the cookie domain to compensate.

**Why:** Starting Google sign-up on the new website domain while returning to the legacy registered callback domain caused legitimate sign-ups to fail state verification.

**How to apply:** Hand off initiation to the configured callback origin first, retaining signup/login and workshop context. After verification, return to the current website origin. Keep preview flows isolated from production.

Billing returns should preserve the exact trusted website origin that initiated checkout or the billing portal, including the distinction between `getceeda.com` and `www.getceeda.com`.

**Why:** Sessions are held in origin-scoped browser storage. A legacy billing return address redirected to another domain, leaving checkout successful but billing-status requests unauthorized and repeatedly refreshing.

**How to apply:** Do not use a stale shared app address for billing returns or accept arbitrary client origins. Keep preview returns in preview, require matching return destinations when reusing payable links, and stop polling when the browser needs to sign in again.
