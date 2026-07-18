---
name: Public auth page mode routing
description: Why "Forgot?" links can appear dead on the public /auth page and how the reset flow is split between public and tenant zones
---

# Public auth page mode routing

**Rule:** On the public login page (`/auth`), never "fix" a dead link by changing the navigation mechanism (Link → button → anchor). Check where the route actually lands first. The router's catch-all `/auth/:rest*` renders AuthPage itself, so any `/auth/...` link that has no dedicated mode appears to do nothing — the page re-renders identically.

**Why:** The "Forgot?" link pointed to `/auth/reset-password`, which matched the catch-all and re-rendered the same login form. Multiple navigation-mechanism rewrites (wouter Link, navigate(), window.location.href, plain anchor) all "worked" but showed the same page, wasting several debugging rounds. The symptom "clicking does nothing" was actually "navigates to itself."

**How to apply:**
- Public auth flows are handled as in-place modes inside AuthPage (`signin | magic | reset | confirm`), not separate routes. `/auth/reset-password` → reset-request form; `/auth/reset-password?token=...` → set-new-password form.
- Tenant flows use dedicated routes: `/{slug}/forgot-password`, `/{slug}/reset-password?token=...`.
- Password-reset emails: users with a tenant slug get `/{slug}/reset-password?token=...`; platform staff (null tenant) get `/auth/reset-password?token=...` — an empty slug would otherwise produce a broken `//reset-password` URL.
- There are TWO "Forgot?" links in the codebase (public AuthPage and TenantLoginPage). When a login-page bug is reported, confirm which login page the user is on before editing.
