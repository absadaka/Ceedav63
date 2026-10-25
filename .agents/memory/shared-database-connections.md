---
name: Shared database connection budget
description: Production Supabase session-pool exhaustion and aggregate connection budgeting.
---

Treat Supabase session connections as a shared finite budget, not an independent allowance for each API process.

**Why:** On 2026-10-25, production telemetry confirmed intermittent job-detail failures with EMAXCONNSESSION and a provider-reported session-pool cap of 15. A local pool maximum of 10 per process does not protect against aggregate exhaustion when multiple autoscale processes or preview clients share the endpoint. Telemetry did not identify exactly which clients occupied the slots.

**How to apply:** Verify current provider limits, connection mode and competing clients before changing settings. Account for all processes and deployment overlap. Do not silently switch endpoints, buy capacity or change production configuration. A database 500 must not be presented as proof a job was deleted; white-page causes still require browser-side evidence.
