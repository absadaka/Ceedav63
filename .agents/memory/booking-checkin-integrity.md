---
name: Booking check-in integrity
description: Atomic check-in, mileage conflict recovery and unfinished-job visibility.
---
Booking check-in must not commit its status separately from linked-job creation. Retries must recover an already checked-in booking without creating duplicate jobs.

**Why:** A valid mileage rejection left bookings checked in with no job; the UI discarded the explanatory error. The user approved fixing this in both environments, while retaining reasoned mileage overrides.

**How to apply:** Keep creation, mileage validation, quick-repair quotation and booking status in one transaction. Offer correction or a reviewed, reasoned override; never invent corrected readings for existing customer records.

Unfinished jobs must not disappear merely because they are old. Delivered/cancelled history must remain accessible.

**Why:** The board's creation-date cutoff hid all the user's production service jobs, even jobs awaiting invoicing or delivery.

**How to apply:** Treat completed-work, invoiced and paid-but-undelivered jobs as unfinished operations; make limited board results and full history access clear.
