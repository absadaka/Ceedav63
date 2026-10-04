---
name: Shell output parsing
description: Line-ending handling when transferring local Git metadata through tool callbacks.
---

Normalize CRLF to LF before parsing shell callback output as Git metadata. Prefer explicit structured fields over slicing a displayed raw Git object.

**Why:** The shell callback can return CRLF even for Linux Git output. Looking for an LF-only blank line can fail and accidentally include object headers in a tag annotation.

**How to apply:** When publishing annotated tags through the GitHub API, verify the exact annotation and target commit before creating the tag reference. Compare the resulting object hash with the local tag where possible.