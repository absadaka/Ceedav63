> Site header/footer on blog pages come from the shared public chrome. See PUBLIC_PAGES.md; do not add blog-specific chrome.

# Admin publishing

Structured editorial handoffs using **Admin form fields**, labelled fenced metadata,
and a fenced **Content** section are also supported. Their title and article body
are imported without the surrounding setup instructions; separately boxed FAQ
questions/answers become reader-visible FAQs. Public HTTPS JPG, PNG and WebP links
are downloaded into persistent storage during import. Pexels photo-page links in
numbered image tables are supported: the Hero row supplies the cover and IMAGE
markers place inline photos. Unavailable links, local files and animation references
are reported for manual uploading; they are never fabricated. Review image rights
and the preview before publishing. Imports are limited to 16 linked images, 8 MB
per download and a 30-second download budget.

Use **Platform Admin → Content → Blog** to create, import, preview, and publish articles.
The database is now the source of truth for live posts. Saving a draft does not change
its published snapshot. Publish/unpublish takes effect without rebuilding or republishing
the Replit app. Only platform admins can manage articles.

Supported imports: Markdown with optional YAML frontmatter, text, HTML, Word `.docx`
(text only), or JSON containing article fields and `body`/`content`. Conversation archives
and PDFs are not article imports. Upload images separately; they are stored persistently.

The initial deployment creates only the new blog tables and imports the existing article
once. An initialization marker prevents deleted posts from returning after a restart.
Development and production retain separate posts and uploaded images.

The Markdown/Astro instructions below describe the original static content and template
fixtures. Adding a source Markdown file is no longer a way to publish a live article:
import it through the admin editor instead. Astro still builds the public shell,
styles, About page, and private development test page; live posts and discovery files
are rendered on the server from published database snapshots for all visitors.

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
