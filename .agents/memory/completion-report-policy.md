---
name: Completion report policy
description: Structured report lifecycle, sharing, typed input and billing boundaries
---

Job Completion Reports use the workshop's saved logo at the top, with the CEEDA logo and "Powered by ceeda" at the bottom.

**Why:** The user explicitly requested workshop-first report branding, with CEEDA attribution only at the end.

**How to apply:** Keep standalone previews/downloads and emailed report attachments consistent; when no workshop logo is configured, show the workshop name rather than CEEDA in the header.

Admin and Owner use the structured form directly in the Job Card's Job Report tab, replacing the legacy report-entry editor. They can fill an absent report, review technician submissions, and see a clear approved state.

**Why:** The user requested this manager workflow, including filling reports when the technician has not done so.

**How to apply:** Reuse the same report and approval history rather than creating a separate manager report. Admin/Owner can author a report even when no technician is assigned.

Recovery of unsaved web report drafts is intentionally browser-session-local, not a cross-device draft store. A recovered draft must retain the revision it was edited against, except when its own in-flight save is acknowledged.

**Why:** Workshop browsers can be shared; long-lived local copies increase exposure. Rebasing a recovered draft onto the current revision without review could silently overwrite another manager's changes.

**How to apply:** Scope recovery to the signed-in identity, tenant and job; require explicit consent to replace a conflicting draft with the server version. Advance a persisted draft's revision after its own successful save only if it still matches that request's base revision, even when the original editor unmounted.

Invoice emails keep invoice details and only a short one-line report summary in the body. Attach one PDF with the invoice on page 1 and the approved completion report on page 2.

**Why:** The user replaced the earlier inline-report requirement with a combined two-page PDF.

**How to apply:** Include customer-facing report details and evidence in the attachment, not the email body; never expose draft reports or internal review notes. Never silently truncate details to fit.

Technician report submission moves an in-progress job to Work Done and stops work timing. Service Advisor, Admin or Owner approval gates customer sharing, not physical work completion. Corrections and amendments must preserve previous submitted and approved versions.

**Why:** The user selected “On submission” when asked when the job should move to Work Done.

Final comments are typed, with an optional on-demand AI draft: a short summary built only from the recorded tasks, parts, inspection and findings, which the technician reviews and edits before saving. It never auto-saves or auto-submits. Still no voice recording or transcription.

**Why:** The user first excluded voice/AI, then later explicitly asked for an AI-written short summary that the technician can modify.
- The section is titled "Work Summary" everywhere (form, PDF, email). AI text is impersonal ("The job was completed…"), never first person ("I completed…").
  **Why:** the user asked for this on 2026-12-03.

Record actual tasks, materials and inspection findings separately from billing. Recording an additional part does not silently change the approved quotation, invoice or stock.

**Why:** Technician reports document what occurred; changing commercial scope must preserve the existing customer re-approval and technician pricing restrictions.

**How to apply:** Keep the report attached to the existing workshop/job/technician, retain source input and approved snapshots, and protect evidence by both tenant and report permissions. Private confirmed evidence must not remain writable via an upload URL.

Invoice attachments may use multiple invoice pages, followed by the approved completion report; do not reinstate an exactly-two-page document limit.

**Why:** The user authorized fixing blocked invoice delivery when legitimate saved invoice notes exceeded one page, without deleting that information.

**How to apply:** Preserve all invoice items and notes and number the complete document, including the report, in order.
