---
name: Inspection waiting and manual override
description: User-requested manager gating while technician inspection is pending.
---
In the main portal, Job Cards in Inspection hide Add Service and Add Parts while waiting for the technician. Assignment shows “Waiting for technician to accept the job”; the technician starting inspection is acceptance, after which show “Waiting for technician to complete inspection” with moving dots.

Make the waiting area prominent with two visible steps: Accept Job and Complete Inspection. Check each off only when its corresponding action has happened.

Both technician and admin inspection screens need editable AI writing, like completion reports. The reviewed inspection text belongs in the Job Card's notes and the quotation's customer-facing Notes, preserving unrelated notes. Inspection writing describes findings and proposed work rather than claiming repairs were already performed.

On the main portal, Add Service and Add Parts must have identical form layouts with different accent colors, and both must show prices on the inspection page.

Only Owner/Admin may force inspection when the technician cannot proceed. This enables manual inspection entry with a confirmed reason and named audit; it is not a shortcut past estimation, customer approval or later billing gates. After technician submission or manual override, services and parts can be reviewed/added and the normal estimation flow continues. Express is unchanged.

**Why:** The user requested clear waiting states and an admin fallback instead of immediately exposing inspection item entry on the main portal.

**How to apply:** Preserve the distinction between assignment, technician-started inspection and findings submission. Keep waiting status fresh across sessions, and enforce manual takeover permissions and current-stage checks on the server.
