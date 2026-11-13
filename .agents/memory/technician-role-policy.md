---
name: Technician role scope
description: User-confirmed technician visibility, privacy and approved-inspection rules
---

Technicians should see only Inspection and Work Started stages. In Inspection they can add notes, services and parts, without seeing prices. They must not see customer email addresses or phone numbers, quotations or invoices.

Bookings remain accessible read-only with customer name, car details, issue/customer request and appointment date/time; no customer contacts.

Technicians cannot move backward except Work Started → Inspection. Preserve named, reasoned confirmation for that exception.

Once an inspection is approved, only an Admin or Owner may change it from their own account. Returning to Inspection does not itself revoke approval or unlock technician edits.

**Why:** The user explicitly requested this scope and confirmed “Admin and Owner only” when asked who may edit after approval.

**How to apply:** Enforce privacy and permitted actions in server responses and mutations as well as the UI. Existing paid-invoice delivery and fresh-approval work-start gates still apply. This request did not add an assigned-jobs-only rule.
