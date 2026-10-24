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

## http-cache-semantics: GHSA-ch52-4w7c-c8xp

On 2026-10-24, upgrading from 4.2.0 to the latest release, 4.3.0, clears
the version-based advisory but **does not fix the reproduced behavior**.
A shared response containing `Set-Cookie` without explicit public caching
can still be reused when a client sends `max-stale`, despite its security-zeroed
freshness lifetime.

The workspace therefore pins 4.3.0 and applies
`patches/http-cache-semantics@4.3.0.patch`. It requires revalidation for
non-storable responses, `no-cache`, `Vary: *`, and shared responses restricted
by `proxy-revalidate` or non-public cookies, before considering stale reuse.
Ordinary publicly cacheable stale responses remain supported.

`pnpm run test:dependency-security` exercises the actual policy used by
Expo's ngrok → got → cacheable-request dependency chain. Tests cover both
forms of `max-stale`, serialized cache policies, restricted responses,
and valid public caching. The cookie regression was confirmed to fail
against unpatched 4.3.0 and pass with the patch.

Do not remove this patch based solely on an audit or a version bump.
Retest the restricted-response regression against the replacement release.

## Dependency upgrade verification (2026-10-24)

The 29 reported findings are addressed by upstream dependency upgrades
and the verified local patches above. Both pnpm and the workspace dependency
scanner now report only the unsuppressed `node-forge@1.4.0` version warning.

Zod is upgraded to 4.6.7 together with compatible Drizzle, form resolver,
and validation-error adapters. Regression tests check rejection of oversized
constrained arrays before element validation, including asynchronous parsing,
and adapter behavior for valid and invalid inputs.

Verification passed:

- 11 dependency-security tests and 127 API tests.
- Production web, admin, and API builds.
- Expo production exports for both iOS and Android.
- Shared-library, admin, technician, and mockup type checks.
- Reproducible installation with the frozen lockfile.

The overall type check still reports existing API and web application errors.
Comparison against a clean copy of the original commit, installed with its
original frozen lockfile, found no added or removed diagnostics. These
unrelated application errors were not changed as part of dependency remediation.