---
name: Apollo demo scheduling
description: Why demo times must remain requests until Apollo calendar availability and booking are actually connected
---

Treat a selected demo time as a preference, not a confirmed appointment, unless a live scheduler has reserved it. Apollo's documented Meetings flow uses a hosted scheduling page connected to a calendar; the public API documentation found for contacts and deals does not establish an availability-and-booking API.

**Why:** A local list of weekday times can collect intent but cannot prevent conflicts with a salesperson's actual calendar. Claiming a booking or Apollo CRM sync before connection would mislead leads and sales staff.

**How to apply:** When enabling Apollo, use the authorized connector for CRM operations and an actual Apollo Meetings scheduling page or another connected calendar for real slot availability. Only then change copy and status from "requested" to "confirmed."

Apollo's public scheduling page should open as an external link rather than an iframe: its response includes a `frame-ancestors` policy that does not permit embedding from Ceeda. A successful page load proves the scheduler is publicly visible, not that any individual booking completed. Until a trusted Apollo meeting event or lookup is integrated, the admin request inbox represents fallback requests only; bookings are confirmed and managed on Apollo's page.

**Why:** The browser cannot reliably observe a hosted booking's completion, and a link click must not become a false confirmation.

**How to apply:** Keep meeting confirmation within Apollo and direct staff there for booked slots; never derive a confirmed local status from opening the page or from syncing a contact.