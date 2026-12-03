---
name: Service-job billing gates
description: Delivery and payment indicators must follow invoice truth, not a job's workflow status.
---

Service jobs require a paid, synchronized latest linked invoice before delivery. Tracker clicks and action buttons must use the same gate, with a server-side check preventing alternate callers from bypassing billing. Show “Paid” only when the invoice itself is paid.

**Why:** The user reported that clicking the Delivered tracker circle from Work Done closed a job with no invoice, made all stages green, and falsely displayed “Paid.” They explicitly required the same gate for tracker clicks and buttons.

**How to apply:** Recheck current invoice state at delivery, preserve the invoice-sync warning when billing details changed, and reject blocked transitions without status/history writes. Never infer payment from a delivered or paid job status. Do not silently repair historical delivered jobs; investigation and correction are separate work.

A fully paid invoice automatically moves a Job Card from Work Done to Invoiced (manual payment and Stripe). Delivery stays a manual "Deliver the Vehicle" press, which closes the job as Vehicle Delivered.

**Why:** The user reported jobs stuck at Work Done after payment and specified paid → Invoiced → Deliver the Vehicle → completed.

The user's request to merge the Delivered board column into Work Done is a display grouping change, not permission to rewind delivered jobs or remove the delivery stage.

**Why:** They asked to remove the column and place its cards under Work Done; existing billing and closed-job safeguards must remain intact.
