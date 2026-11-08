---
name: Canonical production domain
description: User now wants ceeda.me browser visits redirected to getceeda.com
---

The user changed the preferred website domain to `https://getceeda.com` and requested that typing `ceeda.me` takes visitors there, preserving paths and query strings. Keep both old domains connected to serve redirects.

**Why:** Explicit user request on 2026-11-08 supersedes the previous www.ceeda.me preference. Deployment metadata can still name www.ceeda.me as primary; that is not the user's preferred destination.

**How to apply:** Use getceeda.com for website canonical URLs. Keep preview local. Do not blindly redirect API POSTs, webhooks or OAuth callbacks: these can have provider-registered URLs and host-bound state. Check integrations separately before changing those. Domain cookies/storage do not transfer, so visitors may need to sign in again. Confirm current connected domains with deployment metadata rather than assuming DNS or TLS works.
