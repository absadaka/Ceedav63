---
name: Job Card flow gates
description: User-specified rules for booking intake, sending to technician, auto quotations, Start the Work and report vs invoice approval (Job Cards only).
---
- A newly created Job Card booking appears only in Bookings as New Booking (internally pending). Changing its status to Confirmed creates or reuses an actual Job Card under New. Vehicle Check-In is then performed from that card.
  **Why:** the user clarified the desired confirmation-first flow, replacing the earlier pending-booking projection. Never show unconfirmed booking records on the Job Cards board.
- Do not offer new-card creation on either the Job Cards page or the Express page. New Job Cards and Express cards must be created through the booking flow.
  **Why:** the user explicitly requested booking-only creation rather than creation options on either board.
  **How to apply:** keep booking entry in Bookings; do not restore creation buttons or creation drawers on these pages. Editing existing cards is unaffected.
- Show all six Job Card board stages: New, Checked-in, Inspection, Work in Progress, Work Done, Delivered. Cards must resize with available space rather than requiring a horizontally oversized board.
  **Why:** The user explicitly selected “Show all six stages” after clarifying the original request for five; Express was not included.
  **How to apply:** keep six columns on wide screens and wrap stages on narrow devices to preserve readable cards. This is board grouping, not permission to bypass workflow gates.
- Confirmation must atomically save the booking status and linked card, preserving existing cards and preventing duplicates. Job allowance is used when the actual card is created; a failed confirmation must leave the booking unconfirmed.
- Admin button Checked-in → Inspection is "Send to Technician"; "Start Inspection" is reserved for the technician's timer button.
- Checked-in → Inspection requires both technician and bay (UI disabled + server 409 "Assign a technician and bay first.").
- After client approval, replace the estimation send/review action with "Assign to Start". Sending is a handoff, not a work-stage change: only the technician's start should start the normal work flow and its timer. Highlight the running timer on the Job Card and refresh the admin view when the technician starts.
  The "Next required action" panel must also remove the technician inspection progress tracker after approval and focus on Assign to Start, then waiting for technician start.
  **Why:** the user specified approval → send to technician → technician starts, with an obvious live timer, rather than the manager's approval action starting time.
- Handoffs must apply to the current approval and uninterrupted Estimation stage. Re-approval or a new Estimation cycle requires a fresh handoff; retrying an unchanged handoff must not duplicate it.
  **Why:** a previous handoff must not authorize a revised scope or a new inspection cycle.
- While awaiting technician start, show Admin/Owner "Force Start Work" below the waiting message. Require a reason in a dialog and record the named manager and reason in history; start the existing work timer without bypassing current quotation approval or scope checks.
  **Why:** the user requested an admin override with a reason after handing work to the technician.
- Technician "Stop timer & submit" and manager "Move to Estimation" share one quotation helper: create a draft with catalogue prices, or append only missing items (never duplicate); added items revoke approval.
- Treat Move to Estimation and quotation readiness as one operation; its Send action must appear without a reload. Informational messaging must not delay the committed stage becoming visible.
  **Why:** The user reported an approximately 50-second refresh and a missing Send button until reload. A successful stage response must already represent a usable estimate.
- Sending an invoice requires an approved completion report (UI shows "Approve Report First"; API 409 report_approval_required); creating a draft invoice does not. The approved report goes out as page 2 of the invoice PDF.
  **Why:** the user (2026-12-03) reversed the earlier "invoice independent of report approval" rule after customers got invoices without the report.
**Why:** the user's six-issue Job Card fix list (2026-12-02), with "Do not change anything else" — Express labels/flow were deliberately left unchanged.
**How to apply:** keep these gates aligned in both UI and API; don't extend them to Express without asking.
- "Deliver the Vehicle" on Job Cards opens a signed handover: Vehicle condition confirmed and Keys Returned (both required; the user removed the Customer Paid check — paid invoice is still enforced separately), customer rating 1–5 (+ optional comment) and a drawn customer signature; only then does the job become Delivered. API requires the handover for service_job → delivered.
  **Why:** the user asked for this handover popup on 2026-12-03.
- The post-check-in "Assign bay and technician" popup also sends the Job Card to the technician (Checked-in → Inspection) in one step; the manual Send to Technician button remains only as a fallback.
  **Why:** the user asked on 2026-12-03 to skip the separate button press. Express was not changed.
- VIN is read-only on Job Card / Express detail pages; "the vin number should not be changed from the job card, it only can be changed from customer page" (user, 2026-12-03). The vehicle API itself is shared, so this is a UI rule.
- Do not show or edit estimated completion date/time on Job Cards. Keep the technician's estimated work duration.
  **Why:** The user requested removing “Est. Completion time and date” from the Job Card, not the separately requested technician duration estimate.
- Cancelling a job from the Job Card requires a reason (UI + API 400 cancellation_reason_required) and cancels the linked open booking with the same reason; cancelled bookings show red.
  **Why:** the user asked on 2026-12-03 ("admin must add a reason (its not optional)", booking color red). No customer cancellation email is sent from this path.
