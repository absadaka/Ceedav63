---
name: Express Jobs scope
description: User-confirmed separation, visual reuse and shortened workflow for Express Jobs.
---

Express Jobs is the only operational Express section, immediately under Job Cards. The old Express page is removed. Its existing records belong in read-only history inside Express Jobs, with original stages, invoices and reports preserved rather than migrated.

Use the exact design, look and feel and functions of Job Cards, but remove New, Estimation/customer quotation approval, Work Started, Delivered and Paid. The remaining workflow is Checked-in → Inspection → Work Done → Invoiced. Invoice payment tracking remains separate from job stages.

**Why:** The user requested the four-stage flow, then explicitly asked to remove the old Express page and chose to keep its records as read-only history.

**How to apply:** Route all new Express bookings and job creation into Express Jobs. Preserve old links as redirects to history, block changes to historical records on the server, and keep ordinary Job Cards unchanged. Keep completion-report, financial and role protections without a quotation-approval dependency in Express Jobs.
