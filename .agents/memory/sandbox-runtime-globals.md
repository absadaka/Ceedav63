---
name: Sandbox runtime globals
description: Impure notebook callbacks can expose fewer browser globals than application Node
---

Do not assume that globals available in the application's Node runtime also exist in the impure notebook sandbox. Some notebook versions disable durable Date.now() and do not expose AbortSignal inside impure functions.

**Why:** Runtime capabilities differ across sandbox versions; date generation and HTTP timeout code can fail before the request is sent.

**How to apply:** Put genuinely current date/time calculations in a small impure function. Check optional timeout globals before using them, or use curl with a bounded timeout for ad-hoc requests. For state-changing requests, determine whether a failure occurred before sending before retrying, to avoid duplicate records.