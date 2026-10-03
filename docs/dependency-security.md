# Dependency security maintenance

## node-forge: GHSA-86w9-cpqp-85rv / CVE-2026-85393

As of 2026-10-02, the latest published `node-forge` release is 1.4.0,
and no published upstream release fixes this advisory. Upgrading Expo CLI
does not resolve it: its latest release also depends on the affected package.

The workspace pins `node-forge` to 1.4.0 and applies
`patches/node-forge@1.4.0.patch` through pnpm's `patchedDependencies`.
The patch is the RSA validation change proposed in
[upstream PR 1152](https://github.com/digitalbazaar/forge/pull/1152).
It rejects extra children in the nested DigestAlgorithm sequence, while
preserving the valid OID-only and OID-plus-NULL forms. Both Expo CLI and
Expo's certificate-signing package receive the patch.

Run `pnpm run test:dependency-security` to verify that malformed nested
DigestAlgorithm values are rejected and normal RSA signatures still work.
The tests resolve the actual transitive dependencies used by Expo.

Version-based dependency audits still report `node-forge@1.4.0` because
they cannot inspect pnpm patches. This advisory is **not suppressed** or
treated as an upstream-fixed release. The vulnerable code is locally
remediated; the upstream version warning remains.

When an upstream fixed release becomes available, replace the pin with a
compatible fixed release, remove the patch registration and patch file,
and rerun the regression tests and Expo iOS/Android production bundles.