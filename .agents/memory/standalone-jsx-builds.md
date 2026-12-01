---
name: Standalone JSX builds
description: Preview rebuilds can inherit development settings while bundling production React
---
Keep JSX compilation and the bundled React runtime in the same mode for standalone public bundles, including builds triggered by the preview watcher.

**Why:** The watcher inherits a development environment. Defining React's environment as production alone does not stop Vite emitting development-only JSX calls, which crash in the browser even when server-rendered HTML looks correct.

**How to apply:** Explicitly align the JSX transform with the bundled runtime. Verify a rebuild under a development environment and exercise client interactions on a non-SPA blog page; an SSR test or screenshot alone does not verify client mounting.
