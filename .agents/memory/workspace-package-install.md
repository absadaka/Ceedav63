---
name: Workspace-scoped package installs
description: Installing a runtime dependency in an artifact when the package helper targets the workspace root
---

For a pnpm monorepo artifact, the language-package helper invokes a root-level add and rejects workspace-root installation; it also rejects package tokens beginning with flags, so it cannot express a filtered install. Use a workspace-filtered pnpm add for the artifact after confirming the helper cannot target it.

**Why:** Runtime imports belong in the artifact's own dependencies; placing a connector SDK at the root makes artifact builds unreliable and conflicts with pnpm's root-add guard.

**How to apply:** When adding a package to a workspace member, try the managed helper first, then use pnpm's filter targeting that package if the helper returns the workspace-root guard. Avoid pinning dependencies only at the root.