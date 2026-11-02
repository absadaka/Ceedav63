import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";
import { CATEGORIES } from "./lib/site";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").or(z.date()).transform((v) => new Date(v));

const blog = defineCollection({
  loader: glob({ pattern: "**/*.{md,mdx}", base: "./content/blog" }),
  schema: z.object({
    title: z.string().max(60),
    description: z.string().max(160),
    slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).refine(s => !["about", "category", "blog-assets"].includes(s), "This slug is reserved"),
    pubDate: date,
    updatedDate: date.optional(),
    category: z.enum(CATEGORIES),
    tags: z.array(z.string()).default([]),
    author: z.string().default("Ceeda Team"),
    heroImage: z.string().regex(/^\/images\/blog\/.+\.webp$/, "heroImage must be a .webp under /images/blog/"),
    heroAlt: z.string().min(1),
    ogImage: z.string().regex(/^\/images\/blog\/.+\.webp$/, "ogImage must be a .webp under /images/blog/").optional(),
    keywords: z.array(z.string()).optional(),
    ogTitle: z.string().optional(),
    ogDescription: z.string().optional(),
    faq: z.array(z.object({ question: z.string(), answer: z.string() })).optional(),
    draft: z.boolean(),
  }),
});

export const collections = { blog };
