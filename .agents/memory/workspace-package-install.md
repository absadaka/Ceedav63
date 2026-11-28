---
name: Workspace-scoped package installs
description: Workspace-scoped installs and Metro watcher interruptions during dependency updates
---

For a pnpm monorepo artifact, the language-package helper invokes a root-level add and rejects workspace-root installation; it also rejects package tokens beginning with flags, so it cannot express a filtered install. Use a workspace-filtered pnpm add for the artifact after confirming the helper cannot target it.

**Why:** Runtime imports belong in the artifact's own dependencies; placing a connector SDK at the root makes artifact builds unreliable and conflicts with pnpm's root-add guard.

**How to apply:** When adding a package to a workspace member, try the managed helper first, then use pnpm's filter targeting that package if the helper returns the workspace-root guard. Avoid pinning dependencies only at the root.

Running pnpm installs or rebuilding sibling web artifacts while the technician Expo preview is active can interrupt Metro's file watcher when watched directories disappear.

**Why:** Metro scans the shared workspace, including transient installer directories and generated sibling web output. Removing and recreating those directories can terminate Metro with ENOENT even when no mobile code changed.

**How to apply:** Treat watcher failures during sibling installs/builds as environment interruptions, not evidence of a mobile regression. Finish the batch before restoring the existing mobile workflow; do not upgrade Expo packages to address this race.