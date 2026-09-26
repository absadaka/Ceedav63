---
name: Apollo demo scheduling
description: Why demo times must remain requests until Apollo calendar availability and booking are actually connected
---

Treat a selected demo time as a preference, not a confirmed appointment, unless a live scheduler has reserved it. Apollo's documented Meetings flow uses a hosted scheduling page connected to a calendar; the public API documentation found for contacts and deals does not establish an availability-and-booking API.

**Why:** A local list of weekday times can collect intent but cannot prevent conflicts with a salesperson's actual calendar. Claiming a booking or Apollo CRM sync before connection would mislead leads and sales staff.

**How to apply:** When enabling Apollo, use the authorized connector for CRM operations and an actual Apollo Meetings scheduling page or another connected calendar for real slot availability. Only then change copy and status from "requested" to "confirmed."