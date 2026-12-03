---
name: General upload security
description: Why general uploads cannot return unrestricted direct-cloud capabilities
---
General uploads must enforce byte limits before cloud storage accepts a file and must charge reservations even if never claimed.

**Why:** The existing sidecar signer has no verified support for signed size/header constraints. Declared size validation or deleting an oversized object after upload does not prevent the initial storage charge. The bounded API PUT receiver deliberately preserves the request-then-PUT client contract instead of introducing a new user flow.

**How to apply:** Do not replace this receiver with an unrestricted presigned cloud URL as a performance optimization. A future direct-upload implementation must first prove cloud-enforced size limits, replay protection and shared reservation budgets. See `artifacts/api-server/UPLOAD_SECURITY.md` for the scope and limits.
