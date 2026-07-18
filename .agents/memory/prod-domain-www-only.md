---
name: Production domain is www-only
description: ceeda.me (bare) refuses connections; only www.ceeda.me is served. Email links / APP_URL must use www.
---

The rule: any absolute URL generated for production (email links, redirects, APP_URL) must use `https://www.ceeda.me`, never the bare `https://ceeda.me`.

**Why:** The deployment's verified custom domain is `www.ceeda.me` (confirmed via getDeploymentInfo primaryUrl). The bare apex domain refuses connections (ERR_CONNECTION_CLOSED). A password-reset email built with `APP_URL=https://ceeda.me` produced links that failed to load for the user even though the email itself sent fine — the page worked perfectly when tested at the www URL.

**How to apply:** When debugging "link in email doesn't work" or any prod URL issue, first call `getDeploymentInfo()` and compare its `primaryUrl` to whatever domain the code/env uses — do not assume the apex works. If the user later adds an apex→www redirect at their DNS provider, this constraint relaxes, but www remains the canonical primary URL. Note: outbound curl from the workspace shell returns HTTP 000 for external domains — use the external-URL screenshot tool to probe production instead.
