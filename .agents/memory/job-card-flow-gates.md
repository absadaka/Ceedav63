---
name: Job Card flow gates
description: User-specified rules for booking intake, sending to technician, auto quotations, Start the Work and report vs invoice approval (Job Cards only).
---
- Booking Check in opens the Job Card's Vehicle Check-In immediately; Start Check-in on the job stays only as a backup.
- Pending and confirmed Job Card bookings appear under New before check-in. Showing them must not create jobs or consume the job allowance; check-in replaces the booking with its linked Job Card without duplicates.
  **Why:** the user explicitly chose "Show bookings under New" after finding that new bookings were absent from Job Cards.
- Admin button Checked-in → Inspection is "Send to Technician"; "Start Inspection" is reserved for the technician's timer button.
- Checked-in → Inspection requires both technician and bay (UI disabled + server 409 "Assign a technician and bay first.").
- Technician "Stop timer & submit" and manager "Move to Estimation" share one quotation helper: create a draft with catalogue prices, or append only missing items (never duplicate); added items revoke approval.
- Invoice creation/sending at Work Done never depends on report approval; customer report sharing requires approval ("Report must be approved before sharing.").
**Why:** the user's six-issue Job Card fix list (2026-12-02), with "Do not change anything else" — Express labels/flow were deliberately left unchanged.
**How to apply:** keep these gates aligned in both UI and API; don't extend them to Express without asking.
