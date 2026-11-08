---
name: Ceeda blog guidelines
description: User's standing requirements for blog setup and every future article.
---

Follow these guidelines whenever writing a new Ceeda article or blog post:

- Add the blog to the existing website at `/blog`; use a separate blog app only if the project is empty.
- Use Astro to generate pages whose full article text is present in HTML, not available only after client-side JavaScript runs.
- Store each article as one Markdown file with its images.
- Use brand colour `#161aff`, Inter and a blue call-to-action box at the end of every article. The user now requires the blog header, logo and footer to be exactly the same as the main website, superseding the original blog-specific header button.
- Support Key Takeaways, a table of contents, tables, checklists, visible FAQs and related articles.
- Generate page/article structured metadata automatically, plus a sitemap, RSS feed and `llms.txt` listing articles.
- Configure `robots.txt` to explicitly allow AI search engines including ChatGPT, Claude, Perplexity, Google, Bing and Apple.
- Setup includes one hidden test post to inspect all article elements. Check its preview before publishing the first article.
- Show page source containing the full article text as the final rendering check.
- The named setup instructions are `00-replit-blog-setup.md`; the first article instructions are `01-auto-repair-shop-workflow.md`.
- Article #1's links assume `getceeda.com/blog`. Tell the user if the implementation uses a different location so they can update those links. Do not silently substitute the separately mentioned `getceed.com`.

The user explicitly confirmed `getceeda.com` as the blog's canonical domain.

**Why:** The user supplied these as guidelines to be followed every time a new article or blog is written.

**How to apply:** Consult these requirements before changing blog architecture or adding content. Verify the intended canonical domain before generating absolute links. Obtain the actual setup/article files rather than treating their filenames or the summary as their full contents.

Keep the blog's static pages separate from the workshop React application, and navigate between them with real document requests rather than SPA navigation. Draft HTML must never be served from the production output, even if preview build files exist on disk.

**Why:** The user requires complete article HTML for all visitors, while the existing workshop application must remain unchanged. Bot-only HTML injection does not satisfy that requirement.

**How to apply:** Verify normal and crawler user agents get identical article HTML, production drafts return 404, and every discovery feed excludes drafts. Check assets and category routes as well as article routes when changing Express integration.

Astro's Vite dependency needs its own override rather than the workspace's Vite-7 constraint. The first attempted compatible Astro-6 packages were blocked by the package firewall; Astro 7 built successfully with its scoped Vite dependency and the explicit legacy Markdown/rehype processor package.

**Why:** Applying the shared Vite override to Astro caused an unavailable `transformWithOxc` import; newer Astro's default Markdown processor also does not run legacy rehype plugins without its compatibility package.

**How to apply:** Preserve the main application's Vite version; check Astro's supported dependency range and Markdown processor when upgrading. Never bypass the package firewall.
