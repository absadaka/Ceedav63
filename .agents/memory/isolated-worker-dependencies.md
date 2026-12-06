---
name: Isolated worker dependency resolution
description: Why temporary bundled test workers need per-workspace dependency resolution under pnpm.
---

Resolve bundled integration workers' external packages relative to their source workspace, not their temporary output location.

**Why:** pnpm keeps dependencies scoped to individual workspace packages. A temporary worker cannot discover those packages through its parent directories; linking just the API's node_modules also misses dependencies owned by the schema workspace.

**How to apply:** When an integration worker bundles project source into a temporary directory, retain each importer's workspace when resolving external dependencies. Do not solve missing modules by hoisting unrelated packages or weakening production database initialization.
