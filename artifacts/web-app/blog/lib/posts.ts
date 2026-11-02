import { getCollection, type CollectionEntry } from "astro:content";
import sharp from "sharp";
import path from "node:path";

export type Post = CollectionEntry<"blog">;
export const includeDrafts = process.env.BLOG_INCLUDE_DRAFTS === "1";

const byDate = (a: Post, b: Post) => b.data.pubDate.getTime() - a.data.pubDate.getTime();

/** Published posts only. Never contains drafts, regardless of flags. */
export async function getPublished(): Promise<Post[]> {
  return (await getCollection("blog", (p) => !p.data.draft)).sort(byDate);
}
/** Drafts, only when BLOG_INCLUDE_DRAFTS=1. */
export async function getDrafts(): Promise<Post[]> {
  if (!includeDrafts) return [];
  return (await getCollection("blog", (p) => p.data.draft)).sort(byDate);
}
/** Posts that get a page generated. */
export async function getRenderable(): Promise<Post[]> {
  const posts = [...(await getPublished()), ...(await getDrafts())];
  const seen = new Set<string>();
  for (const post of posts) {
    if (seen.has(post.data.slug)) throw new Error(`Duplicate article slug: ${post.data.slug}`);
    seen.add(post.data.slug);
  }
  return posts;
}

export function readingTime(body = ""): number {
  const words = body.replace(/```[\s\S]*?```/g, " ").replace(/<[^>]+>/g, " ").replace(/[#>*_\-|\[\]()!]/g, " ").split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 220));
}

const dimCache = new Map<string, { width: number; height: number }>();
export async function imageSize(src: string) {
  if (dimCache.has(src)) return dimCache.get(src)!;
  const meta = await sharp(path.join(process.cwd(), "public", src)).metadata();
  const d = { width: meta.width ?? 1200, height: meta.height ?? 630 };
  dimCache.set(src, d);
  return d;
}
