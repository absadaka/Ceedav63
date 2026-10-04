---
name: Canonical production domain
description: Keep www.ceeda.me canonical; alternate production hostnames can now serve the website too
---

The rule: any absolute URL generated for production (email links, redirects, APP_URL) must use `https://www.ceeda.me`, never the bare `https://ceeda.me`.

**Why:** The deployment's verified primary URL is `https://www.ceeda.me`. Previously, bare-domain password-reset links failed to load. On 2026-10-04, fresh checks showed that the bare domain and the deployment's additional Replit hostname both served the website without redirecting to www; the old claim that the bare domain refuses connections is no longer current.

**How to apply:** Get current deployment metadata and check each relevant hostname rather than assuming that served aliases redirect. Page reachability and API-origin acceptance are separate checks: a functioning alternate hostname does not establish that its browser events are accepted. Keep generated links canonical unless the user changes that decision. Outbound curl worked during the fresh checks; do not assume the earlier HTTP 000 limitation remains.
