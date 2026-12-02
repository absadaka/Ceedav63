---
name: Express Jobs scope
description: User-confirmed separation, visual reuse and shortened workflow for Express Jobs.
---

The active section is called **Express**, immediately under Job Cards, not Express Jobs. The old Express page is removed. Its existing records belong in clearly labelled read-only history, with original stages, invoices and reports preserved rather than migrated.

Reuse the design and functions of Job Cards, with a subtle amber background and stronger amber border for active Express cards only. Remove New, Estimation/customer quotation approval, Work Started, Delivered and Paid. The remaining workflow is Checked-in → Inspection → Work Done → Invoiced. Invoice payment tracking remains separate from job stages.

**Why:** The user requested the four-stage flow, removal of the old Express page with read-only history, then the name Express and differently colored cards.

**How to apply:** Route all new Express bookings and job creation into Express Jobs. Preserve old links as redirects to history, block changes to historical records on the server, and keep ordinary Job Cards unchanged. Keep completion-report, financial and role protections without a quotation-approval dependency in Express Jobs.
