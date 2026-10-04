---
name: Workspace-scoped package installs
description: Workspace-scoped installs and Metro watcher interruptions during dependency updates
---

For a pnpm monorepo artifact, the language-package helper invokes a root-level add and rejects workspace-root installation; it also rejects package tokens beginning with flags, so it cannot express a filtered install. Use a workspace-filtered pnpm add for the artifact after confirming the helper cannot target it.

**Why:** Runtime imports belong in the artifact's own dependencies; placing a connector SDK at the root makes artifact builds unreliable and conflicts with pnpm's root-add guard.

**How to apply:** When adding a package to a workspace member, try the managed helper first, then use pnpm's filter targeting that package if the helper returns the workspace-root guard. Avoid pinning dependencies only at the root.

Running pnpm installs while the technician Expo preview is active can interrupt Metro's file watcher when temporary dependency directories disappear.

**Why:** Metro scans the shared workspace node_modules tree, including transient installer directories, even when the new dependency belongs only to the API artifact.

**How to apply:** After the complete install batch, if Metro reports ENOENT for a temporary dependency directory, restart its existing managed workflow once. Do not change Expo code or upgrade packages to repair this transient watcher failure.