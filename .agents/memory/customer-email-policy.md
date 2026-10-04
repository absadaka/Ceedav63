---
name: Customer email policy
description: Workshop template style, collection notices, and production-only automation constraints
---

New workshop-customer emails should match the existing simple workshop-branded layout.

**Why:** The user explicitly asked for simple templates matching the earlier emails.

**How to apply:** Reuse the shared email wrapper instead of creating a separate visual theme.

Vehicle collection emails belong when the work is done, not when an invoice is created or paid. Appointment reminders default to 24 hours before confirmed appointments unless the user changes that timing.

**Why:** The user requested the collection notice at the work-done stage; the reminder timing was an implementation default because no timing was specified.

**How to apply:** Preserve the distinction between completed work, payment, and actual vehicle collection. Skip obsolete reminders after cancellation, rescheduling, or check-in.

Automated customer-email queues must not be populated or drained by development/preview activity.

**Why:** This project uses an external Supabase database shared with production; a preview-created pending message could otherwise be delivered to a real customer by a later production worker.

**How to apply:** Keep production gating at both enqueue and delivery boundaries. Timed reminders also need an always-on worker or a separate scheduled runner: Autoscale traffic-driven wakeups do not guarantee a reminder deadline. Do not replace the live web app with a non-HTTP scheduled deployment.