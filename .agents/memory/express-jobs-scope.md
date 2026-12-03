---
name: Express Jobs scope
description: User-confirmed separation, visual reuse and shortened workflow for Express Jobs.
---

The active section is called **Express**, immediately under Job Cards, not Express Jobs. The old Express page is removed. Its existing records belong in clearly labelled read-only history, with original stages, invoices and reports preserved rather than migrated.

Confirming an Express booking creates or reuses its Express card immediately, like Job Cards; do not wait for booking check-in. Signed vehicle intake is completed from that card.

**Why:** The user selected “Create card on confirmation” rather than matching the full Job Card check-in and assignment flow.

**How to apply:** Confirmation is atomic and idempotent, including job allowances. A confirmed booking is not proof of signed intake; later check-in reuses the same card.

For pending and confirmed Express bookings, offer only confirmation/opening the confirmed card, not Check-in or Set Pending, matching Job Card bookings. Perform signed check-in from the Express card.

**Why:** The user explicitly removed Check-in from the booking status choices for Express and asked to keep only Confirmed.

Reuse the design and functions of Job Cards. Express pages, job details and history use the accent **#FF5C00** with subtle orange backgrounds and stronger orange card borders; other modules retain their own themes.

Keep the outer sides of Express pages white, not amber.

**Why:** The user explicitly corrected the outer-page background; orange remains the content accent.

Do not show or edit the estimated completion date/time on Express cards.

**Why:** The user explicitly requested removing estimated completion from the Express card page, matching Job Cards.

Express job card boxes also have white backgrounds; retain orange borders and accents.

**Why:** The user explicitly requested white card boxes in addition to white page sides.

Identify Express bookings with a flash (lightning-bolt) symbol in Bookings.

**Why:** The user requested the flash symbol to distinguish Express bookings.

**Why:** The user replaced the earlier amber-card treatment with an explicit orange Express-page theme.

Express has only three operational stages: **Checked-in → Work Done → Delivered**. Checked-in includes the shared Job Card vehicle check-in form, recording services/parts and notes, and Complete Job. Completion tasks/materials are pre-filled as completed/installed; staff record exceptions and a required final comment. There is no separate Inspection, Estimation, Work Started, Invoiced or Paid stage.

**Why:** The user explicitly replaced the previous four-stage Express workflow with these three steps.

**How to apply:** Keep invoicing and payment inside Work Done. A fully paid, synchronized latest invoice is required for delivery. Express handover requires keys returned, customer rating and signature, not the Job Card vehicle-condition checkbox. Retain ordinary Job Card requirements. Existing Express Inspection records display in Checked-in and Invoiced/Paid records display in Work Done without rewriting stored history.

**How to apply:** Route all new Express bookings and job creation into Express Jobs. Preserve old links as redirects to history, block changes to historical records on the server, and keep ordinary Job Cards unchanged. Keep completion-report, financial and role protections without a quotation-approval dependency in Express Jobs.

Starting Express at Checked-in does not mean customer authorization and vehicle condition have already been recorded. A signed initial intake is required before completing work, without adding New back to the workflow.

**Why:** The user retained initial check-in inside Checked-in while removing the separate Inspection stage.

**How to apply:** Treat workflow stage and saved intake as separate facts. Keep form eligibility, attachment uploads and submission aligned, and never reopen an existing signed intake just because the stage is still Checked-in.

Express reports use recorded work services and parts as their source, not quotations. New source items must reach existing drafts without resetting entered work. Express reports omit Inspection Results, Additional Findings, and Photos & Evidence; ordinary Job Cards retain them.

**Why:** The user explicitly selected Inspection services and parts and requested the three sections be removed from Express reports only.

**How to apply:** Sync editable reports and keep financial adjustments out. Preserve submitted/approved versions and stored legacy details; new scope on a locked report requires corrections or an amendment, not a silent rewrite.
