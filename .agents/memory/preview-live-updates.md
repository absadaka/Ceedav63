---
name: Preview live updates
description: Distinguish healthy page serving from a working live-update connection in the proxied preview.
---

A successful workflow restart and fresh screenshot do not prove an already-open user preview received frontend edits. Check the proxied HMR connection separately when users report unchanged UI.

**Why:** The preview served current source while the user's browser retained the previous page because Vite middleware's separate WebSocket port was not forwarded.

**How to apply:** Keep middleware-mode HMR on the application's routed HTTP listener and verify a real WebSocket connection through the development domain. Existing tabs loaded before a connection fix may require one refresh. Do not treat authenticated-data 401s in the screenshot browser as an HMR failure.
