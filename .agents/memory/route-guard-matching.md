---
name: Route guard matching
description: Integrity checks must recognize every path and linked-resource identity that the router accepts.
---

Security and immutability checks must use the same case-insensitive matching and decoded parameter identities as the active Express router. PostgreSQL UUID identity also includes hyphenless, braced and alternatively hyphenated forms, not only canonical text. Consider related record IDs in request bodies and current records that share an archived quotation.

**Why:** A strict text-format guard can skip requests that the router and database still accept. Alternate UUID forms and indirect links can address a protected record without using its ordinary URL.

**How to apply:** When adding protected mutation routes, test mixed-case paths, encoded/hyphenless/braced identifiers and linked-resource edits against unchanged stored snapshots. Normalize IDs to database identity before checking protection. Do not rely on hidden buttons or matching only the usual URL.
