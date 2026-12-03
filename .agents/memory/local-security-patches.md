---
name: Audits and local security patches
description: Distinguishing verified local remediation from a clean version-based dependency audit.
---

When upstream has no fixed release, a narrowly scoped, reproducible security
patch can remediate the vulnerable code without clearing a version-based
dependency audit. Do not rename the package, invent a fixed version, or suppress
the advisory just to obtain a clean scan.

**Why:** Expo depends on node-forge, whose latest published release still lacked
the nested DigestAlgorithm validation fix on 2026-10-02. The proposed upstream
change rejected the malicious structures in regression tests, but both pnpm
and the workspace security scan still flagged the upstream version. Calling
that a clean audit would misrepresent what was verified.

**How to apply:** Preserve the patch until a genuine compatible upstream fix is
available. Report separately which findings were removed by upgrades and which
were locally remediated but remain visible to version-based scanners. Verify
that the regression fails without the patch and passes with it.

Do not assume that a newer version which clears an advisory actually fixes the
behavior. Keep regression coverage for security-sensitive package replacements.

**Why:** The latest http-cache-semantics release cleared its version-based
warning but still let client max-stale directives reuse cookie-bearing shared
responses whose freshness was zeroed for security. A targeted patch was needed
even after upgrading.

**How to apply:** Before removing local cache-policy hardening, verify that
max-stale cannot override security restrictions, while legitimate public stale
caching still works. Use behavior tests, not only scanner results.

A pnpm patch-hashed resolution path is not proof that the installed files
contain the patch.

**Why:** A cached http-cache-semantics installation resolved under the expected
patch hash but lacked its security guard. Its behavioral regression caught
the missing hardening even though the patch registration and lockfile agreed.

**How to apply:** If a previously passing patch regression fails after an
install, inspect the resolved file before changing the patch logic. Reapply
from clean package contents or refresh the patch hash, then rerun the
behavioral test and a frozen-lockfile install.

When adapting a stream consumer to an async-iterable dependency API, test
completion and full-input checksums, not just extracted output.

**Why:** An archive reader can stop at its end marker before the upstream
Node stream ends. Returning its iterator can destroy the stream and abort
the surrounding pipeline even though the requested files were extracted.
Small single-read fixtures can also conceal incomplete checksum consumption.

**How to apply:** Preserve upstream ownership when the dependency stops
reading, then explicitly drain remaining bytes before completing a hashing
pipeline. Include a multi-read fixture with trailing bytes and a malformed
input rejection test when updating an archive dependency or its adapter.