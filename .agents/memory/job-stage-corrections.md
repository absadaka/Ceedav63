---
name: Job stage corrections and comebacks
description: Confirmed, attributed backward moves; restricted corrections after invoicing; Delivered never rewinds.
---

Every backward stage move requires explicit confirmation and a nonblank reason. Record the authenticated staff member, timestamp, source and destination; never trust a caller-supplied actor identity. Show the reason and name in the activity timeline.

**Why:** The user demonstrated that earlier tracker circles silently rewound jobs, including a paid, delivered job whose card said it was closed.

**How to apply:** Enforce the same rule on tracker, dialog and API callers, rechecking the reviewed source stage under a lock. Cancelling the dialog or rejecting a stale/unauthorized request must not change status or add history.

Once any invoice exists, only Owner or Admin may move the job backward. This includes draft invoices and legacy Invoiced/Paid stages. A correction does not undo the invoice, payment, signed intake or customer consent. Backward-move reasons are internal audit records, not work reports or triggers for customer collection messages.

**Why:** The user explicitly requested role-based limits after invoicing. The conservative cutoff is invoice creation, using the existing Owner/Admin roles.

**How to apply:** Check current billing state on the server, not only the cached stage or hidden UI controls.

Delivered jobs stay closed, even for Owner/Admin. “Reopen as comeback” creates a separate linked service job for the same customer and vehicle, with a required reason and named audit on both jobs. Start fresh check-in, scope, approval and billing; do not copy or alter the original invoice/payment or signed acceptance.

**Why:** The user requested a comeback instead of rewinding Delivered, preserving the closed financial record.

**How to apply:** Only Owner/Admin may create the comeback. Allow at most one active comeback for a closed job so retries or double clicks cannot create duplicate work. Keep links visible on both records and keep link metadata separate from technician findings.
