---
name: Admin console cookie auth vs tenant token auth
description: Two separate auth systems — admin console uses HttpOnly HMAC cookie, tenant app uses bearer session tokens. New login methods must feed both.
---

The rule: the platform admin console authenticates only via the HttpOnly `admin_session` HMAC cookie (validated by `/api/admin/auth/me`), while the tenant web app uses bearer session tokens stored in localStorage. Any new sign-in method (e.g. OAuth) that platform-staff users can use must issue the admin cookie server-side before redirecting — writing user info to localStorage alone leaves them unauthenticated.

**Why:** Google login "worked" (token exchange succeeded, user found) but platform-staff users bounced straight back to the admin login page: the frontend callback stored `admin_user` in localStorage, but the admin console's auth hook calls `/api/admin/auth/me` which only reads the cookie — which was never set. Tenant users were unaffected because their app reads the bearer token.

**How to apply:** When adding or debugging any auth flow, check which of the two session systems the destination app validates against. For platform roles (null tenant_id), issue the admin cookie via the exported helper in the admin routes before redirecting to the admin console.
