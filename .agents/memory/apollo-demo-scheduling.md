---
name: Apollo demo scheduling
description: Why demo times must remain requests until Apollo calendar availability and booking are actually connected
---

Treat a selected demo time as a preference, not a confirmed appointment, unless a live scheduler has reserved it. Apollo's documented Meetings flow uses a hosted scheduling page connected to a calendar; the public API documentation found for contacts and deals does not establish an availability-and-booking API.

**Why:** A local list of weekday times can collect intent but cannot prevent conflicts with a salesperson's actual calendar. Claiming a booking or Apollo CRM sync before connection would mislead leads and sales staff.

**How to apply:** When enabling Apollo, use the authorized connector for CRM operations and an actual Apollo Meetings scheduling page or another connected calendar for real slot availability. Only then change copy and status from "requested" to "confirmed."

The user removed the public Apollo booking option. Keep demo scheduling as preferred-time requests unless they explicitly ask to restore hosted booking. Removing the booking option does not mean removing Apollo CRM lead handling or changing the consent wording.

**Why:** The user asked to remove the Apollo booking option, put preferred time before workshop details, and leave the final acceptance unchanged.

**How to apply:** Keep acceptance at the end of the demo form. Preserve existing request submission and lead handling when editing the public scheduling presentation.

If hosted Apollo booking is requested again, use an external link rather than an iframe: its `frame-ancestors` policy previously blocked embedding from Ceeda. A page load or link click is not proof a booking completed; require a trusted meeting event or lookup before claiming confirmation locally.