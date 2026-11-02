---
title: "Hello world: Ceeda blog component check"
description: "Draft placeholder that exercises every blog component: Key takeaways, table of contents, table, checklist and FAQ."
slug: hello-world
pubDate: 2025-01-15
updatedDate: 2025-01-20
category: Operations
tags: ["placeholder", "components", "job flow"]
author: Ceeda Team
heroImage: /images/blog/hello-world.webp
heroAlt: "Ceeda blog placeholder graphic reading Run your garage smarter on a soft blue background"
faq:
  - question: "Does this draft appear in production?"
    answer: "No. Posts with draft set to true are only built when BLOG_INCLUDE_DRAFTS=1, and never appear in the sitemap, RSS feed or llms.txt."
  - question: "Where do I add new articles?"
    answer: "Add a Markdown or MDX file to artifacts/web-app/content/blog and its WebP images to artifacts/web-app/public/images/blog."
draft: true
---

> Key takeaways
>
> - Every article starts with a short summary box like this one.
> - The table of contents is generated from H2 headings and sits right below this box.
> - Tables, checklists and FAQs all render as plain HTML.

This is placeholder text so every component can be checked before real articles go live.

## A sample table

| Stage | Owner | Typical time |
| --- | --- | --- |
| Checked-in | Service advisor | 6 min |
| Inspection | Technician | 22 min |
| Estimation | Service advisor | 14 min |
| Invoiced | Front desk | 4 min |

## A sample checklist

- [x] Confirm the booking and customer phone number
- [x] Record mileage and fuel level at check-in
- [ ] Photograph existing damage
- [ ] Send the estimate for approval

### A sub-heading with an anchor

H3 headings get an id too, so you can link straight to them.

## A regular quote

> Good shops are not faster at fixing cars. They are faster at deciding what to fix.

That is all for the placeholder. The FAQ below comes from frontmatter and drives the FAQPage schema.
