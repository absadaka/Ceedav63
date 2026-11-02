import type { APIRoute } from "astro";
import { getPublished } from "../lib/posts";
import { SITE } from "../lib/site";

export const GET: APIRoute = async () => {
  const posts = await getPublished();
  const list = posts.length
    ? posts.map((p) => `- [${p.data.title}](${SITE}/blog/${p.data.slug}): ${p.data.description}`).join("\n")
    : "- No articles published yet.";
  const body = `# Ceeda

> Ceeda is garage and auto repair shop management software: bookings, service jobs, quotations, invoices and payments in one system. Slogan: "Run your garage smarter."

Ceeda tracks every vehicle through an 8-stage job flow: New, Checked-in, Inspection, Estimation, Work Started, Work Done, Invoiced, Delivered.

## Key pages

- [Home](${SITE}/): Product overview
- [Features](${SITE}/features): Bookings, service jobs, quick repair, quotations, customers, invoices, inspections
- [Solutions](${SITE}/solutions): Car maintenance, body shops, detailing, tyre shops, quick lubes, multi-branch
- [Pricing](${SITE}/pricing): Plans and pricing
- [Blog](${SITE}/blog): The Ceeda Blog
- [RSS](${SITE}/rss.xml): Article feed

## Articles

${list}
`;
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
