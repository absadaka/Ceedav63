---
name: Tenant plan column is text, not enum
description: tenants.plan was converted from pg enum to free-form text validated against plan_catalog
---

The `tenants.plan` column is **text** (converted from the `plan` pg enum on 2026-08-02, live DB altered with `ALTER COLUMN plan TYPE text`).

**Why:** Plans are dynamic — platform admins create catalog plans (e.g. `trial_plan`) at any time. The old enum (`starter/professional/enterprise`) made signup 500 whenever a tenant picked a non-enum catalog plan.

**How to apply:**
- Onboarding validates the submitted plan against `plan_catalog.plan_key` and 400s on unknown keys; never reintroduce a hard-coded plan union in insert paths.
- Several admin/billing views still hard-code the three legacy plan keys (MRR math, plan breakdown buckets); tenants on other plan keys are simply not counted there — degrade, don't crash.
- The `plan` enum type may still exist in the DB but is unused; don't reference it in new migrations.
