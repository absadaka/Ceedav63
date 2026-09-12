---
name: Unpatched image-size advisories
description: Why transitive image-size resolutions must use a security-maintained compatible fork.
---

The upstream `image-size` package has no published release fixing the ICNS, JXL, and HEIF infinite-loop denial-of-service advisories. Keep transitive consumers on a compatible security-maintained fork until upstream publishes and verifies a fixed release.

**Why:** Every currently published upstream version is affected, including the newest release, so a normal version bump cannot clear or remediate the findings.

**How to apply:** When updating Expo, React Native, or Metro dependencies, verify the dependency audit remains clean and do not remove the fork alias merely because those parent packages changed versions.