---
name: Technician role scope
description: User-confirmed technician visibility, privacy and approved-inspection rules
---

Technicians work with assigned Job Cards and Express jobs only. In Inspection they can add notes, services and parts, without seeing prices. They must not see customer email addresses or phone numbers, quotations or invoices.

Discounts belong only to quotation/invoice accounting and finance. Technicians must not see them as services, parts or completion-report tasks, or edit/delete them.

**Why:** The user explicitly requested that Admin-added discounts stay outside technician work.

**How to apply:** Exclude financial adjustments from technician projections, checklists and catalog choices on the server, including existing draft checklists. Preserve the underlying accounting records.

Technicians have no access to Bookings. They can start work and mark work completed with a required report of what was done. Reports belong on the customer invoice and in the Admin/Owner workflow. Completion is Work Done, not paid or delivered.

Technicians can see all history of jobs they personally completed, including after delivery or reassignment. Historical access is read-only unless the job is currently assigned to them in an actionable stage; do not expose other technicians' history.

Technicians cannot move backward except Work Started → Inspection. Preserve named, reasoned confirmation for that exception.

Once an inspection is approved, only an Admin or Owner may change it from their own account. Returning to Inspection does not itself revoke approval or unlock technician edits.

**Why:** The user explicitly requested this scope and confirmed “Admin and Owner only” when asked who may edit after approval.

**How to apply:** Enforce assignment, privacy and permitted actions in server responses and mutations as well as the UI. Existing paid-invoice delivery and fresh-approval work-start gates still apply. Express retains its existing no-quotation workflow where no quotation is linked.

Assigned, checked-in Job Cards must appear in the technician's Inspection view even while the manager workflow still calls their stage “waiting”.

**Why:** Assignment can be saved after check-in before the manager advances the stage; hiding that stage made valid assignments look missing.

**How to apply:** Keep assigned checked-in work visible and inspection-editable, without bypassing approval to start work or exposing unassigned jobs.

Work timing is internal and visible to technicians and Admin/Owner. Count Work Started sessions, stopping on departure from that stage and accumulating new sessions on restart; do not add timing to customer-facing work reports.

**Why:** The user requested a timer from technician start through completion, retained in logs or an internal report.

**How to apply:** Persist timing with stage changes, not browser lifetime. Do not fabricate historical timing for jobs without recorded sessions.

Job Cards have a technician-started inspection step: Start Inspection starts an inspection timer; Stop & submit requires written findings and at least one service/part, stops the timer and moves the job to Estimation for Admin/Owner to create the quotation. Express keeps its no-inspection flow.

**Why:** The user asked for the technician to time the inspection and send findings plus parts/services expectations to the quotation.

**How to apply:** Inspection time is kept separate from work time (inspection sessions are marked in time-log notes; no schema change). Managers moving the stage do not start the inspection timer; only the technician does.

Technician navigation must match the main portal's existing colors, not a separate technician palette.

**Why:** The user corrected the redesign: “The color of the navigator should match the main portal, don’t change the colors.”

**How to apply:** Preserve the shared navigation appearance and its light/dark choices when revising Job Cards or Express; do not introduce technician-only sidebar colors.

The technician Job Cards board has an Approved Jobs queue between Inspection and Work Started. It represents currently approved work handed to the technician, not work already started. Notify the assigned technician for new assignments and approved-work handoffs.

**Why:** The user requested an additional approved-jobs column and notifications for both assignment types; existing rules still require the technician to start work explicitly.

**How to apply:** Keep approval and dispatch separate, invalidate old handoffs after re-approval, and scope alerts/read status to the individual technician.
