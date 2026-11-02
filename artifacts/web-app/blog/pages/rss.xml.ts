import rss from "@astrojs/rss";
import type { APIContext } from "astro";
import { getPublished } from "../lib/posts";

export async function GET(context: APIContext) {
  const posts = await getPublished();
  return rss({
    title: "The Ceeda Blog",
    description: "Practical guides for auto repair shop owners on bookings, job flow, estimates, invoicing and growth.",
    site: context.site!.toString(),
    items: posts.map((p) => ({
      title: p.data.title,
      description: p.data.description,
      pubDate: p.data.pubDate,
      link: `/blog/${p.data.slug}`,
      categories: [p.data.category, ...p.data.tags],
      author: p.data.author,
    })),
    customData: "<language>en</language>",
  });
}
