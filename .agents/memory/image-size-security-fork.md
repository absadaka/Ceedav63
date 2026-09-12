---
name: Unpatched image-size advisories
description: Why transitive image-size resolutions must use a security-maintained compatible fork.
---

The upstream `image-size` package has no published release fixing the ICNS, JXL, and HEIF infinite-loop denial-of-service advisories. Keep transitive consumers on the security-maintained fork until upstream publishes and verifies a fixed release. The fork must retain the original synchronous file-path input API because Metro passes image paths, not buffers, while building Expo assets.

**Why:** Every currently published upstream version is affected, including the newest release, so a normal version bump cannot clear or remediate the findings. The unpatched fork accepts buffers only and causes Expo production bundling to fail while reading PNG assets.

**How to apply:** Keep the fork alias and its file-path compatibility patch together. When updating Expo, React Native, Metro, or the fork, verify both a clean dependency audit and a production iOS/Android asset bundle.