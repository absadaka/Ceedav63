---
name: PostHog is EU cloud
description: PostHog project lives on EU cloud — all API and ingest hosts must be EU
---
The CEEDA PostHog project (id 238238) is hosted on **PostHog EU cloud**.

**Rule:** Query API must use `https://eu.posthog.com`; browser ingest (posthog-js `api_host`) must use `https://eu.i.posthog.com`.

**Why:** Keys/queries against `app.posthog.com`/`us.posthog.com` return 403 `authentication_failed` (misleading — looks like a bad key), and events sent to the US ingest host silently vanish from the EU project.

**How to apply:** Any new PostHog integration point (server or client) must default to the EU hosts, overridable via `POSTHOG_HOST` / `VITE_POSTHOG_HOST`.
