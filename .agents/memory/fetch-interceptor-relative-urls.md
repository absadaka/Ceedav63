---
name: Fetch interceptor relative URL handling
description: The global window.fetch interceptor in main.tsx must handle relative URLs (/api/…) not just absolute same-origin URLs.
---

## Rule
The `isTenantScoped()` guard in `artifacts/web-app/src/main.tsx` must accept both relative paths and absolute same-origin URLs:

```js
const isRelative = url.startsWith("/");
const isSameOrigin = url.startsWith(window.location.origin);
if (!isRelative && !isSameOrigin) return false;
```

**Why:** Most API calls in the app (DashboardPage, BookingPage, etc.) use relative paths like `/api/dashboard?tenant=...`. The original guard only checked `url.startsWith(window.location.origin)`, which is always false for relative URLs. Result: no `x-user-id` header injected → 401 from the tenant middleware.

**How to apply:** Any time `window.fetch` is patched to add auth headers — always handle both relative and absolute URLs.

Shared API helpers also receive relative URLs. Resolve them with an explicit browser-origin base before adding query parameters; a one-argument URL constructor rejects relative paths and prevents requests from being sent.

## Session key note
localStorage session key is intentionally kept as `ceeda_session` (not renamed during rebrand to ceer>). Changing it would invalidate all existing user sessions.
