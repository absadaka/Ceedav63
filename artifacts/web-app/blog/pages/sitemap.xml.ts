import type { APIRoute } from "astro";
import { getPublished } from "../lib/posts";
import { SITE, STATIC_PAGES, CATEGORIES, catSlug, isoDate } from "../lib/site";

export const GET: APIRoute = async () => {
  const posts = await getPublished();
  const latest = posts[0] ? isoDate(posts[0].data.updatedDate ?? posts[0].data.pubDate) : undefined;
  const urls: { loc: string; lastmod?: string }[] = [
    ...STATIC_PAGES.map((p) => ({ loc: SITE + p })),
    { loc: SITE + "/blog", lastmod: latest },
    { loc: SITE + "/blog/about" },
    ...CATEGORIES.filter((c) => posts.some((p) => p.data.category === c)).map((c) => ({ loc: `${SITE}/blog/category/${catSlug(c)}` })),
    ...posts.map((p) => ({ loc: `${SITE}/blog/${p.data.slug}`, lastmod: isoDate(p.data.updatedDate ?? p.data.pubDate) })),
  ];
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u.loc}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ""}</url>`).join("\n")}
</urlset>
`;
  return new Response(body, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
};
