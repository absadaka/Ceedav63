---
name: Preview live updates
description: Distinguish healthy page serving from a working live-update connection in the proxied preview.
---

A successful workflow restart and fresh screenshot do not prove an already-open user preview received frontend edits. Check the proxied HMR connection separately when users report unchanged UI.

**Why:** The preview served current source while the user's browser retained the previous page because Vite middleware's separate WebSocket port was not forwarded.

**How to apply:** Keep middleware-mode HMR on the application's routed HTTP listener and verify a real WebSocket connection through the development domain. Existing tabs loaded before a connection fix may require one refresh. Do not treat authenticated-data 401s in the screenshot browser as an HMR failure.

When a lazy-loaded page reports an HTML MIME type instead of JavaScript, check its imported child modules too. The outer import error can name the page even when a child module received the SPA fallback; a passing production build alone does not verify development module serving.

**Why:** Dashboard verification exposed a child-module response returning the HTML shell while the parent module and production build worked.

**How to apply:** Verify normal, unmodified module URLs through the running preview and finish with a browser capture rather than assuming a query-string cache bypass proves the issue is resolved.
