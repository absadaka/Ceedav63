---
name: Remote database fixtures
description: Avoid misleading timeouts and overlapping tests against the remote development database.
---
Batch repetitive database fixture inserts instead of awaiting individual network
round trips. Give real transaction-heavy integration tests an explicit timeout
appropriate for the remote database.

**Why:** Correct cleanup fixtures exceeded the default test deadline because of
network latency. Timed-out asynchronous tests continued querying the shared
fixture connection while subsequent tests ran, producing misleading failures.

**How to apply:** For integration suites using the isolated remote development
database, seed sets in one query and account for actual transaction round trips.
Do not interpret a default deadline failure as a product bug without checking
whether the test kept running.
