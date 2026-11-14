---
name: Testing account passwords
description: User-requested shared password policy for testing Replit accounts, without storing credentials in memory.
---

Use the user's shared testing password for accounts on the testing Replit. Store the password only in Secrets, using `DEVELOPMENT_TEST_ACCOUNT_PASSWORD`; never record its value in memory or source code.

**Why:** The user asked to always use their chosen password for testing Replit accounts.

**How to apply:** Use the secret for testing-account creation and authorized testing-password resets. Keep production credentials and production account creation unchanged. Do not broadly reset existing accounts when resolving a request for one account.
