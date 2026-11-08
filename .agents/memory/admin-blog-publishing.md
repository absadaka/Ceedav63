---
name: Admin blog publishing
description: User's console-publishing requirement, public rendering and import compatibility decisions.
---

The user wants to paste or import articles in Platform Admin, preview them, and publish without republishing Replit.

Editorial handoff files contain internal labels and instructions, not just article prose. The user explicitly wants labels such as “Ceeda Blog” and “Article #” kept out of public titles, and technical publishing instructions kept out of the reader preview.

**Why:** Treating an entire handoff document as Markdown exposed internal instructions instead of the actual article.

**How to apply:** Prefer explicitly labelled article fields and content over a handoff's top-level heading. Keep real FAQs. The user approved automatic downloading of linked images; only mark an image imported after fetching and storing its real bytes. Local file references and failed downloads need explicit warnings, not fabricated assets. Show missing publishing requirements clearly rather than leaving Publish silently disabled.

**Why:** Requiring a site deployment for every editorial change does not fit their workflow.

**How to apply:** Treat database published snapshots as authoritative. Source Markdown files are historical seeds/templates, not a second live catalog. Keep saves separate from publishing, guard administration with the real admin cookie and platform_admin role, and preserve complete server-rendered HTML for ordinary visitors and crawlers. Astro remains responsible for the surrounding static shell and styles; the newer console requirement supersedes build-time-only article publishing.

Use the existing API process for public catalog reads rather than opening another database pool in the website process. Do not add process-local published-content caches without cross-instance invalidation.

The workspace loopback router at port 80 is not a production service address. Server-rendered blog catalog requests must use the trusted canonical public origin in deployments, while preview stays on its own router.

**Why:** Production returned 503 for the blog while the public catalog API returned 200; runtime logs confirmed transport failures from the renderer's workspace-only address.

**How to apply:** Verify production-mode catalog routing separately from preview. Never derive the server-side destination from request Host headers or silently fall back to preview data.

**Why:** Supabase connections are shared and constrained, and a publish or unpublish must be immediately visible across autoscale instances.

**How to apply:** Fail explicitly when the catalog is unavailable; never fall back to stale static articles, which could resurrect unpublished content. Bootstrap only the additive blog tables and the initial article once, tracked independently of posts, so deleting an article remains durable across restarts.

Mammoth needs a compatibility patch with the workspace's modern xmldom: explicit application/xml MIME type and the onError callback, not the deprecated errorHandler.

**Why:** Word imports failed even though the package installed and the rest of the CMS passed tests. Downgrading the XML parser would undo the workspace security floor.

**How to apply:** Keep Word-import regression tests and recheck the compatibility patch when upgrading either library.

Preview frames remain script-disabled; allow-same-origin alone is used for rendering sanitized content. Never add allow-scripts to that frame.

**Why:** Opaque-origin frames showed a blank preview in browser checks despite a populated srcdoc and a load event. Tests that only checked the srcdoc falsely passed.

**How to apply:** Verify rendered iframe text and the screenshot, not only its source string. Keep server-side sanitization and the no-scripts sandbox restriction together.
