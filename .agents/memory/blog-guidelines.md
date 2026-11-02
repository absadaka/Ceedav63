---
name: Ceeda blog guidelines
description: User's standing requirements for blog setup and every future article.
---

Follow these guidelines whenever writing a new Ceeda article or blog post:

- Add the blog to the existing website at `/blog`; use a separate blog app only if the project is empty.
- Use Astro to generate pages whose full article text is present in HTML, not available only after client-side JavaScript runs.
- Store each article as one Markdown file with its images.
- Use brand colour `#161aff`, Inter, the `ceeda»` logo, a “Try Ceeda Now »” header button, and a blue call-to-action box at the end of every article.
- Support Key Takeaways, a table of contents, tables, checklists, visible FAQs and related articles.
- Generate page/article structured metadata automatically, plus a sitemap, RSS feed and `llms.txt` listing articles.
- Configure `robots.txt` to explicitly allow AI search engines including ChatGPT, Claude, Perplexity, Google, Bing and Apple.
- Setup includes one hidden test post to inspect all article elements. Check its preview before publishing the first article.
- Show page source containing the full article text as the final rendering check.
- The named setup instructions are `00-replit-blog-setup.md`; the first article instructions are `01-auto-repair-shop-workflow.md`.
- Article #1's links assume `getceeda.com/blog`. Tell the user if the implementation uses a different location so they can update those links. Do not silently substitute the separately mentioned `getceed.com`.

**Why:** The user supplied these as guidelines to be followed every time a new article or blog is written.

**How to apply:** Consult these requirements before changing blog architecture or adding content. Verify the intended canonical domain before generating absolute links. Obtain the actual setup/article files rather than treating their filenames or the summary as their full contents.
