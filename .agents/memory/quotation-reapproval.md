---
name: Quotation re-approval
description: Scope changes invalidate consent; preserve accepted details, summarize revisions, and require fresh approval.
---

The user requires any item change after quotation approval to return the quotation to Draft and require customer re-approval, with a summary of what changed. This includes added zero-priced work, removals, quantity, description and price edits, regardless of whether the job or quotation editor made the change.

**Why:** The user moved an approved job back to Inspection, added a third item at AED 0.00 while the approved quotation still contained two items, and could start work without the customer's approval of that additional scope.

**How to apply:** Keep job scope and quotation scope synchronized, clear old approval on meaningful changes, and retain the previously approved financial details in the revision audit. Gate every work-start entry point on current approval and matching item scope. Genuine unchanged saves must not revoke consent. Keep revision audit notes separate from technician findings and work reports.

Customer approval links must identify the sent revision. An old link must not approve a changed quotation after it is resent. Unchanged legacy links can remain usable only when no revision invalidated them.

**Why:** Resetting status alone is insufficient: the old quotation-ID-only link could otherwise approve the revised scope.

**How to apply:** Validate the sent version again under the same job/quotation locks used by item edits; show the customer the revision summary before confirming approval.

Treat quotation pricing as authoritative during scope comparisons: an inspection item can still have a zero-price placeholder while estimation has assigned its quoted price. Compare quantities, identities, duplicates and zero-priced scope; price edits themselves must revoke approval through the mutation boundary.

**Why:** Blind equality between inspection placeholder prices and quotation prices would block legitimate approved work. Do not reinterpret an explicitly approved free item as permission for newly added free work.
