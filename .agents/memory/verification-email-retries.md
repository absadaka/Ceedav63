---
name: Verification email retry safety
description: Why verification retries reconstruct tokens and retain a stable provider identity
---
Queued verification emails must retain the same link and provider idempotency key across retries and process restarts, without persisting bearer tokens or rendered token-bearing HTML.

**Why:** Rotating a link on every retry can invalidate an email the provider already accepted before the application lost its acknowledgement. The chosen reconstruction approach uses a domain-separated server-secret HMAC over a random public nonce to preserve hash-only token storage without adding a separate encryption secret.

**How to apply:** Treat signing-secret rotation as invalidating pending verification deliveries; users can request a fresh link. Keep retries within the link's 24-hour lifetime and the provider's idempotency window. Never let retries extend token expiry. Account verification is user-initiated in preview only with the existing messaging opt-in; automated draining remains production-only.

Do not borrow another global database connection from a sender while its caller holds a transaction connection.

**Why:** The deliberately small shared pool can fill with concurrent delivery transactions, each waiting indefinitely for an additional connection to load sender settings.

**How to apply:** Read sender settings through the existing transaction and supply them to the transport. Preserve genuine HTTP cancellation for stalled provider requests so user locks are not held indefinitely.
