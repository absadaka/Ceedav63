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