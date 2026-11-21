# Dependency security maintenance

## node-forge: GHSA-86w9-cpqp-85rv / CVE-2026-85393

The workspace now pins `node-forge` to upstream-fixed **1.4.3**. No local
forge patch is needed. This supersedes the historical 1.4.0 patch based on
[upstream PR 1152](https://github.com/digitalbazaar/forge/pull/1152).
Both Expo CLI and Expo's certificate-signing package resolve the same release.

Run `pnpm run test:dependency-security` to verify that malformed nested
DigestAlgorithm values are rejected and normal RSA signatures still work.
The tests resolve the actual transitive dependencies used by Expo.

Keep the malformed nested DigestAlgorithm regressions when upgrading forge
again. Version-based audits now report no forge advisories.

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

## Dependency remediation (2026-11-21)

All 13 requested findings were assessed. Twelve affected package/version
findings were removed with published fixes; the remaining advisory was
withdrawn upstream. Neither pnpm nor the workspace dependency scanner reports
any vulnerabilities. No advisory exclusions or audit suppressions were added.

| Package | Previous version(s) | Resolved version | Advisory |
| --- | --- | --- | --- |
| decode-uri-component | 0.5.0 | 0.5.1 | GHSA-qr28-fpjm-wq7f |
| glob | 13.0.6 | 14.0.6 | GHSA-3g3m-2fjr-6pw4 |
| minimatch | 9.0.9, 10.2.5 | 11.0.9 | GHSA-g3hv-75wg-m249 |
| qs | 6.16.0 | 6.17.1 | GHSA-6pq8-jhm2-2vcw |
| node-forge | 1.4.2 | 1.4.3 | GHSA-6cv4-p8m7-4r25, GHSA-j8rw-jp99-435v, GHSA-w4xr-hqv8-ch44, GHSA-6889-vf6x-f3g5 |
| astro | 7.4.4 | 7.4.13 | GHSA-r3h5-4585-7x3w, GHSA-mh32-jxcr-mh9f |
| fast-xml-parser | 5.7.2 | 5.12.1 | GHSA-474x-hrwr-fgx4 |
| deepmerge | 4.3.1 | Unchanged | GHSA-gcqx-w48m-w2h4 withdrawn |

### Withdrawn deepmerge advisory

[GHSA-gcqx-w48m-w2h4](https://github.com/advisories/GHSA-gcqx-w48m-w2h4)
was withdrawn on **2026-11-16**. GitHub's advisory states: “This advisory
has been withdrawn because it does not describe a security vulnerability.”
There is no patched release; 4.3.1 remains upstream's latest. Retaining the
existing dependency is intentional, not an unresolved or suppressed finding.

### Compatibility and regression coverage

The existing Expo SDK and React Native versions are preserved. Compatible
patch/minor upgrades are used where possible. Because glob and minimatch
have no fixes in the installed major lines, overrides move only their
affected modern versions to the fixed releases; legacy glob 7 / minimatch 3
consumers keep their original APIs. Other pre-existing local security
patches are preserved.

`pnpm run test:dependency-security` now runs 20 tests against actual
application dependencies. Coverage includes malformed decoder input, hostile
comma-array serialization, unterminated XML stop nodes, minimatch pattern
amplification, glob cancellation (promise and stream), Ed25519 identity-key
forgeries, sessionless TLS handshakes, unoffered TLS compression, HTTP header
and cookie whitespace, existing RSA validation, cache restrictions, and Zod
adapters. CPU-exhaustion probes run in child processes with a hard timeout.

One installed cache-policy copy was missing its registered patch despite
resolving under a patch-hashed path. Refreshing the patch hash with a comment
change reapplied the unchanged security logic; the cache regression passes.

Verified:

- `pnpm audit --json` and workspace dependency audit: zero vulnerabilities.
- `pnpm run test:dependency-security`: 20 passed.
- `pnpm --filter @workspace/web-app run test:blog`: 8 passed.
- Web (including Astro blog), admin and API production builds passed.
- Expo production exports passed for both iOS and Android, including assets.
- Technician, admin and mockup type checks passed.
- `pnpm install --frozen-lockfile` passed.
- Public landing page rendered, and API health and blog returned HTTP 200.

Existing broader-check failures were reproduced using an isolated copy of
the original commit installed with its original frozen lockfile:

- `pnpm run typecheck`: the same 16 TS2308 duplicate-export diagnostics in
  `lib/api-zod/src/index.ts`, with no added or removed diagnostics.
- `pnpm --filter @workspace/api-server run test`: 304 passing tests and two
  “No test suite found” failures because existing blog tests use `node:test`
  while this command invokes Vitest.

Astro's existing Vite override still produces peer-range warnings, and its
existing Markdown configuration produces deprecation warnings. The production
blog build and all blog regression tests passed; no unrelated toolchain or
application refactor was included.