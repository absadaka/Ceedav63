import { marked } from "marked";
import sanitizeHtml from "sanitize-html";
import matter from "gray-matter";
import mammoth from "mammoth";
import { z } from "zod";
import { extractEditorialArticle } from "./editorialImport";

export const categories = ["Garage Management", "Operations", "Customer Experience", "Finance & Invoicing", "Marketing & Growth", "Product Updates"] as const;
export const escape = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const imageUrl = z.string().max(2048).refine(s => !s || /^\/(?:images\/blog\/|api\/public\/blog\/images\/)[a-zA-Z0-9/_ .-]+$/.test(s) || /^https:\/\/[^<>"\s]+$/.test(s), "Use an uploaded image or an HTTPS image URL");
export const draftSchema = z.object({
  title: z.string().max(60), slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100).refine(s => !["about","category","hello-world","blog-assets"].includes(s), "Reserved slug"),
  description: z.string().max(160), category: z.enum(categories), tags: z.array(z.string().max(50)).max(20),
  author: z.string().max(100), pubDate: z.string().date(), updatedDate: z.string().date(),
  heroImage: imageUrl, heroAlt: z.string().max(300), ogTitle: z.string().max(120), ogDescription: z.string().max(200),
  body: z.string().max(200_000),
});
export type Draft = z.infer<typeof draftSchema>;
export function normalizeDraft(value: any): Draft {
  const today = new Date().toISOString().slice(0, 10);
  const date = (v: any) => v instanceof Date ? v.toISOString().slice(0,10) : String(v ?? today);
  return draftSchema.parse({
    title: value.title ?? "", slug: value.slug || String(value.title || "untitled").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,""),
    description: value.description ?? "", category: value.category ?? "Operations", tags: value.tags ?? [],
    author: value.author ?? "Ceeda Team", pubDate: date(value.pubDate), updatedDate: date(value.updatedDate ?? value.pubDate),
    heroImage: value.heroImage ?? "", heroAlt: value.heroAlt ?? "", ogTitle: value.ogTitle ?? "", ogDescription: value.ogDescription ?? "",
    body: value.body ?? value.content ?? "",
  });
}
export function validatePublication(d: Draft) {
  for (const field of ["title", "description", "author", "body", "heroImage", "heroAlt"] as const) {
    if (!d[field].trim()) throw new Error(`${field} is required before publishing.`);
  }
}
export function compile(d: Draft) {
  // Markdown never executes MDX/JavaScript. Raw HTML passes through a strict allowlist.
  let body = sanitizeHtml(marked.parse(d.body, { async: false }) as string, {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, "img", "input"],
    allowedAttributes: { a: ["href","title"], img: ["src","alt","width","height"], input: ["type","checked","disabled"], "*": [] },
    allowedSchemes: ["https","http","mailto"], allowProtocolRelative: false,
    transformTags: {
      input: (_tag, attrs) => ({ tagName: "input", attribs: { type: "checkbox", disabled: "", ...(attrs.checked !== undefined ? {checked:""} : {}), "aria-label": "Checklist item" } }),
      img: (_tag, attrs) => ({ tagName: "img", attribs: { ...attrs, loading: "lazy", decoding: "async" } }),
    },
  });
  const toc: {title:string;id:string}[] = [];
  const used = new Set<string>();
  body = body.replace(/<h([123])>([\s\S]*?)<\/h\1>/g, (_all, level, text) => {
    const clean = sanitizeHtml(text,{allowedTags:[],allowedAttributes:{}}); let id = clean.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"") || "section";
    while(used.has(id)) id += "-2"; used.add(id);
    const tag = level === "1" ? "2" : level;
    if(tag === "2") toc.push({title: clean,id});
    return `<h${tag} id="${id}">${text}</h${tag}>`;
  });
  body = body.replace(/<table>/g,'<div class="table-wrap" tabindex="0" role="region" aria-label="Scrollable table"><table>').replace(/<\/table>/g,"</table></div>");
  const nav = `<nav class="toc" aria-label="Table of contents"><p class="toc-title">In this article</p><ol>${toc.map(t=>`<li><a href="#${t.id}">${t.title}</a></li>`).join("")}</ol></nav>`;
  let inserted = false;
  body = body.replace(/<blockquote>([\s\S]*?)<\/blockquote>/g, (all, content) => {
    if(!inserted && /^(?:\s|<[^>]*>)*Key takeaways/i.test(content)) { inserted=true;return `<blockquote class="key-takeaways">${content}</blockquote>${nav}`; } return all;
  });
  if(!inserted) body = nav + body;
  const faqSection = d.body.match(/^## (?:FAQ|Frequently asked questions)\s*\n([\s\S]*?)(?=^## |\s*$)/im)?.[1] ?? "";
  // Stop only at the next H2 or EOF, not at a blank line.
  const faqBody = d.body.split(/^## (?:FAQ|Frequently asked questions)\s*$/im)[1]?.split(/^## /m)[0] ?? faqSection;
  const faq = faqBody.split(/^### /m).slice(1).map(block=>{
    const [question,...answer]=block.split("\n");
    return {question:question.trim(),answer:sanitizeHtml(marked.parse(answer.join("\n"),{async:false}) as string,{allowedTags:[],allowedAttributes:{}}).trim()};
  }).filter(f=>f.answer);
  const readingTime = Math.max(1,Math.ceil(d.body.split(/\s+/).length/220));
  const html = `<article class="article wrap"><nav class="breadcrumbs"><a href="/">Home</a> › <a href="/blog">Blog</a> › ${escape(d.category)}</nav><span class="pill">${escape(d.category)}</span><h1>${escape(d.title || "Untitled draft")}</h1><p class="meta">${escape(d.author)} · ${escape(d.pubDate)} · Last updated ${escape(d.updatedDate)} · ${readingTime} min read</p>${d.heroImage?`<img class="hero-img" src="${escape(d.heroImage)}" alt="${escape(d.heroAlt)}" width="1600" height="800" loading="eager" fetchpriority="high">`:""}<div class="prose">${body}</div><ul class="tags">${d.tags.map(t=>`<li>${escape(t)}</li>`).join("")}</ul><section class="cta"><p>ceeda »</p><h2>Run your garage smarter</h2><p>Bookings, service jobs, estimates, invoices and payments — one simple system that takes every car from check-in to delivery.</p><a class="btn" href="https://getceeda.com">Try Ceeda Now »</a></section></article>`;
  return {...d, html, faq, readingTime};
}
export async function importDocument(filename: string, buffer: Buffer) {
  const ext = filename.split(".").pop()?.toLowerCase();
  if(buffer.length > 2 * 1024 * 1024) throw new Error("Files must be 2 MB or smaller.");
  let text = buffer.toString("utf8");
  if(ext === "docx") text = (await mammoth.convertToHtml({buffer,}, {convertImage:mammoth.images.imgElement(async()=>({src:""}))})).value;
  else if(!["md","markdown","txt","html","htm","json"].includes(ext!)) throw new Error("Supported formats: .md, .markdown, .txt, .html, .json and .docx.");
  if(ext === "json") {
    const value=JSON.parse(text);
    if(!value || Array.isArray(value) || typeof value !== "object" || typeof (value.body ?? value.content) !== "string") throw new Error("JSON must contain an article object with title and body/content, not a ChatGPT conversation archive.");
    return normalizeDraft(value);
  }
  const editorial = extractEditorialArticle(text);
  if (editorial) return normalizeDraft(editorial);
  const parsed = matter(text, { engines: {
    javascript: () => { throw new Error("Executable frontmatter is not supported. Use YAML or JSON metadata."); },
  } });
  let body = parsed.content.trim();
  const title = parsed.data.title || body.match(/^# (.+)$/m)?.[1] || body.match(/<h1[^>]*>(.*?)<\/h1>/i)?.[1] || filename.replace(/\.[^.]+$/,"").replace(/[-_]/g," ");
  body=body.replace(/^# .+\n/,"").replace(/<h1[^>]*>.*?<\/h1>/i,"").trim();
  // Frontmatter FAQ is appended as visible Markdown so preview/schema always agree.
  if(Array.isArray(parsed.data.faq) && !/^## (FAQ|Frequently asked questions)/im.test(body)) body += "\n\n## FAQ\n\n" + parsed.data.faq.map((f:any)=>`### ${f.question}\n\n${f.answer}`).join("\n\n");
  return normalizeDraft({...parsed.data,title,body});
}
