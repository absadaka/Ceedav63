# Ceeda Blog guide

Static Astro blog living inside `artifacts/web-app`, served at `https://getceeda.com/blog`.

## Where things live

| What | Path |
| --- | --- |
| Articles (.md or .mdx) | `artifacts/web-app/content/blog/<slug>.md` |
| Article images (WebP) | `artifacts/web-app/public/images/blog/` (URL `/images/blog/...`) |
| Templates, styles, routes | `artifacts/web-app/blog/` |
| Blog-only static files (favicon, schema logo) | `artifacts/web-app/blog-public/blog-assets/` (URL `/blog/blog-assets/...`) |
| Config | `artifacts/web-app/astro.config.mjs` |
| Output | `dist/blog-production` (published only) or `dist/blog-preview` (with drafts) |

## Add an article

1. Create `content/blog/my-article.md`. Frontmatter (validated at build; invalid files fail the build):

```yaml
title: "Max 60 characters"
description: "Max 160 characters"
slug: my-article            # lowercase-hyphenated, becomes /blog/my-article
pubDate: 2025-03-01
updatedDate: 2025-03-10     # optional
category: Operations        # Garage Management | Operations | Customer Experience | Finance & Invoicing | Marketing & Growth | Product Updates
tags: ["job flow"]
author: Ceeda Team          # default
heroImage: /images/blog/my-article.webp
heroAlt: "Describe the image"
ogTitle: "Optional"
ogDescription: "Optional"
faq:                        # optional; renders visible FAQ + FAQPage schema
  - question: "..."
    answer: "..."
draft: false
```

2. Body is Markdown (GFM). Supported: H2/H3 (auto ids), tables (scrollable on mobile), `- [ ]` checklists (read-only), blockquotes. A blockquote whose first line is `Key takeaways` becomes the highlighted box; the table of contents (from H2s) is inserted right after it (or at the top if there is none).
3. Put FAQ in frontmatter (not a "## FAQ" heading) so the schema matches the visible text.

## Add an image

Export as WebP (1200x630 recommended for heroes) into `public/images/blog/`. Width/height are read with sharp at build time, so no manual dimensions are needed. Convert other formats with:

```bash
cd artifacts/web-app && node -e "require('sharp')('in.png').webp({quality:80}).toFile('public/images/blog/name.webp')"
```

## Build

```bash
cd artifacts/web-app
pnpm run blog:build                          # production -> dist/blog-production (no drafts)
pnpm run blog:build:preview                  # preview -> dist/blog-preview (drafts included)
```

Drafts are only rendered with `BLOG_INCLUDE_DRAFTS=1`; they get a noindex tag, a yellow DRAFT banner and a dev-only list on /blog. They are never in the article grid, sitemap, RSS or llms.txt.

## Generated routes

`/blog`, `/blog/about`, `/blog/category/<category>`, `/blog/<slug>`, `/sitemap.xml` (site pages + published posts), `/rss.xml`, `/llms.txt`, `/robots.txt`.
