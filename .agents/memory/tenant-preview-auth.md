---
name: Tenant preview authentication
description: Why an app-preview screenshot of protected tenant pages may not show real records
---

The static app-preview browser can render the tenant shell while its API requests return 401 because that browser does not carry a signed-in tenant session. A screenshot of a bookings page in this state cannot validate populated calendar cards, advisor columns, or production records.

**Why:** The public shell remains visible even when protected API data is unavailable; previously it could display zero counts, giving a misleading impression that the schedule was empty.

**How to apply:** Verify protected pages with builds and data-aware tests as well as an app-preview screenshot for layout and loading/error states. Do not seed fake live records or claim real booking data was visually verified from an unauthenticated preview.

A successful API response and a working error boundary do not establish that the populated page renders correctly. Include representative legacy JSON shapes in real-browser regression checks, not only empty arrays and new-format fixtures.

**Why:** A production job returned HTTP 200 while legacy note attachment values crashed its renderer. Anonymous screenshots and normal-format fixtures missed that failure.

**How to apply:** Reproduce the offending data shape with fictional browser-only responses, assert the intended content is visible and the recovery screen is absent, and keep production investigation read-only.