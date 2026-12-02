---
name: Booking check-in integrity
description: Atomic check-in, mileage conflict recovery and unfinished-job visibility.
---
Job Card booking confirmation must not commit its status separately from linked-job creation. Express still creates its job at booking check-in. Retries must reuse existing linked jobs without duplicating or resetting them.

**Why:** A valid mileage rejection left bookings checked in with no job; the UI discarded the explanatory error. The user approved fixing this in both environments, while retaining reasoned mileage overrides.

**How to apply:** For Job Cards, create the New card on Confirmed, then complete vehicle intake from the card. For Express, keep booking check-in and job creation atomic. The user's updated requirement is to collect mileage only at the service-job stages, not in the booking form or booking check-in. Never copy historical booking mileage into a new job or change vehicle mileage during booking confirmation/check-in. Preserve mileage validation and reasoned overrides at service-job stages.

Unfinished jobs must not disappear merely because they are old. Delivered/cancelled history must remain accessible.

**Why:** The board's creation-date cutoff hid all the user's production service jobs, even jobs awaiting invoicing or delivery.

**How to apply:** Treat completed-work, invoiced and paid-but-undelivered jobs as unfinished operations; make limited board results and full history access clear.
