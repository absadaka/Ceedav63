import { readFileSync } from "node:fs";
import path from "node:path";
import type { Request, Response } from "express";
import { renderPublicChrome } from "./publicChrome";

const SITE="https://getceeda.com";
// The workspace's port-80 router is not available inside deployed services.
// Production uses our verified canonical origin, never a request Host header.
export function blogCatalogUrl(deployed = process.env.REPLIT_DEPLOYMENT === "1") {
  return `${deployed ? SITE : "http://127.0.0.1:80"}/api/public/blog`;
}
const escape=(v:unknown)=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
const json=(v:unknown)=>JSON.stringify(v).replace(/</g,"\\u003c");
type Post={title:string;slug:string;description:string;category:string;author:string;pubDate:string;updatedDate:string;heroImage:string;heroAlt:string;ogTitle:string;ogDescription:string;html:string;body:string;readingTime:number;faq:{question:string;answer:string}[]};
const categories=["Garage Management","Operations","Customer Experience","Finance & Invoicing","Marketing & Growth","Product Updates"];
const catSlug=(s:string)=>s.toLowerCase().replace(/&/g,"and").replace(/[^a-z0-9]+/g,"-");
function imageURL(src:string){return src.startsWith("/")?SITE+src:src;}
function card(p:Post){return `<article class="card"><a class="card-link" href="/blog/${escape(p.slug)}"><img src="${escape(p.heroImage)}" alt="${escape(p.heroAlt)}" width="1600" height="800" loading="lazy"><div class="card-body"><p class="card-cat">${escape(p.category)}</p><h3>${escape(p.title)}</h3><p class="card-desc">${escape(p.description)}</p><p class="card-meta">${escape(p.pubDate)} · ${p.readingTime} min read</p></div></a></article>`;}

/** Every request reads the published snapshot through the existing API process.
 * Keeps the website from opening another database pool and avoids stale instance caches. */
export async function serveRuntimeBlog(req:Request,res:Response,output:string,root=path.resolve(output,"..","..")) {
  let posts:Post[];
  try{
    const response=await fetch(blogCatalogUrl(),{signal:AbortSignal.timeout(12_000)});
    if(!response.ok)throw new Error(`Blog catalog returned ${response.status}`);
    posts=await response.json() as Post[];
    if(!Array.isArray(posts))throw new Error("Invalid blog catalog");
  }catch(error){
    console.error("[blog]",error instanceof Error?error.message:"Catalog unavailable");
    res.status(503).set("Retry-After","30").type("html").send('<!doctype html><html lang="en"><title>Blog temporarily unavailable</title><h1>The blog is temporarily unavailable.</h1><p>Please try again shortly.</p></html>');return;
  }
  posts.sort((a,b)=>b.pubDate.localeCompare(a.pubDate));
  res.set("Cache-Control","no-store");
  const route=req.path.replace(/\/+$/,"");
  if(route==="/sitemap.xml"){
    const original=readFileSync(path.join(output,"sitemap.xml"),"utf8").replace(/<url>[\s\S]*?<\/url>/g,node=>/<loc>[^<]*\/blog(?:[\/<])/.test(node)?"":node);
    const today=new Date().toISOString().slice(0,10);
    const categoryEntries=[...new Set(posts.map(p=>catSlug(p.category)))].map(slug=>({slug:`category/${slug}`,updatedDate:today}));
    const entries=[{slug:"",updatedDate:today},{slug:"about",updatedDate:today},...categoryEntries,...posts];
    res.type("application/xml").send(original.replace("</urlset>",entries.map(p=>`<url><loc>${SITE}/blog${p.slug?"/"+escape(p.slug):""}</loc><lastmod>${escape(p.updatedDate)}</lastmod></url>`).join("")+"</urlset>"));return;
  }
  if(route==="/rss.xml"){
    res.type("application/rss+xml").send(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>The Ceeda Blog</title><link>${SITE}/blog</link><description>Practical guides for auto repair shop owners</description>${posts.map(p=>`<item><title>${escape(p.title)}</title><link>${SITE}/blog/${p.slug}</link><guid>${SITE}/blog/${p.slug}</guid><description>${escape(p.description)}</description><pubDate>${new Date(p.pubDate+"T12:00:00Z").toUTCString()}</pubDate></item>`).join("")}</channel></rss>`);return;
  }
  if(route==="/llms.txt"){
    res.type("text/plain").send(`# Ceeda\n\nGarage management software: bookings, service jobs, estimates, invoices and payments.\n\n## Articles\n${posts.map(p=>`- [${p.title.replace(/[\r\n]/g," ")}](${SITE}/blog/${p.slug}): ${p.description.replace(/[\r\n]/g," ")}`).join("\n")}\n`);return;
  }
  // Same header/footer as the main site (shared React chrome, server-rendered).
  const chrome=await renderPublicChrome(root,route);
  let title="The Ceeda Blog | Run your garage smarter",description="Practical guides for auto repair shop owners on bookings, job flow, estimates, invoicing and growth.";
  let content="",ogTitle="",ogDescription="",image="/images/blog/auto-repair-shop-workflow-og.webp",schema:object[]=[];
  let post:Post|undefined;
  if(route==="/blog" || route.startsWith("/blog/category/")){
    const category=route==="/blog"?undefined:categories.find(c=>catSlug(c)===route.split("/").pop());
    if(route!=="/blog"&&!category){res.sendStatus(404);return;}
    const filtered=category?posts.filter(p=>p.category===category):posts;
    if(category)title=`${category} articles | The Ceeda Blog`;
    content=`<section class="hero hero-dark"><div class="wrap"><p class="eyebrow">The Ceeda Blog</p><h1>${escape(category??"Run your garage smarter")}</h1><p class="sub">${description}</p><p class="hero-links"><a href="/blog/about">About the blog</a><a href="/rss.xml">RSS feed</a></p></div></section><div class="wrap"><nav aria-label="Filter by category"><ul class="filters"><li><a href="/blog" ${!category?'aria-current="page"':""}>All</a></li>${categories.map(c=>`<li><a href="/blog/category/${catSlug(c)}" ${c===category?'aria-current="page"':""}>${escape(c)}</a></li>`).join("")}</ul></nav>${filtered.length?`<div class="grid">${filtered.map(card).join("")}</div>`:'<div class="empty"><h2>No articles yet</h2><p>New guides are coming soon.</p></div>'}</div>`;
    schema=[{"@context":"https://schema.org","@type":"Blog",name:"The Ceeda Blog",url:SITE+route,blogPost:filtered.map(p=>({"@type":"BlogPosting",headline:p.title,url:SITE+"/blog/"+p.slug}))},{"@context":"https://schema.org","@type":"Organization",name:"Ceeda",url:SITE,logo:SITE+"/blog/blog-assets/ceeda-logo.svg"}];
  }else{
    post=posts.find(p=>route==="/blog/"+p.slug);
    if(!post){res.status(404).type("html").send('<!doctype html><html lang="en"><title>Article not found</title><meta name="robots" content="noindex"><h1>Article not found</h1><a href="/blog">Back to articles</a></html>');return;}
    title=post.title;description=post.description;ogTitle=post.ogTitle;ogDescription=post.ogDescription;image=post.heroImage;content=post.html;
    const related=posts.filter(p=>p.slug!==post!.slug&&p.category===post!.category).slice(0,3);
    if(related.length)content+=`<section class="wrap related"><h2>Related articles</h2><div class="grid">${related.map(card).join("")}</div></section>`;
    schema=[{"@context":"https://schema.org","@type":"BlogPosting",headline:title,description,image:imageURL(image),datePublished:post.pubDate,dateModified:post.updatedDate,author:{"@type":"Organization",name:post.author},publisher:{"@type":"Organization",name:"Ceeda",logo:{"@type":"ImageObject",url:SITE+"/blog/blog-assets/ceeda-logo.svg"}},mainEntityOfPage:SITE+route,articleSection:post.category},
    {"@context":"https://schema.org","@type":"BreadcrumbList",itemListElement:[["Home",SITE],["Blog",SITE+"/blog"],[title,SITE+route]].map(([name,item],i)=>({"@type":"ListItem",position:i+1,name,item}))}];
    if(post.faq.length)schema.push({"@context":"https://schema.org","@type":"FAQPage",mainEntity:post.faq.map(f=>({"@type":"Question",name:f.question,acceptedAnswer:{"@type":"Answer",text:f.answer}}))});
  }
  res.type("html").send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><meta name="description" content="${escape(description)}"><link rel="canonical" href="${SITE+route}"><meta name="theme-color" content="#161aff"><link rel="icon" href="/blog/blog-assets/favicon.svg"><link rel="stylesheet" href="/blog-assets/editor.css">${chrome.head}<meta property="og:type" content="${post?"article":"website"}"><meta property="og:site_name" content="Ceeda"><meta property="og:title" content="${escape(ogTitle||title)}"><meta property="og:description" content="${escape(ogDescription||description)}"><meta property="og:image" content="${escape(imageURL(image))}"><meta property="og:url" content="${SITE+route}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${escape(ogTitle||title)}"><meta name="twitter:description" content="${escape(ogDescription||description)}"><meta name="twitter:image" content="${escape(imageURL(image))}"><link rel="alternate" type="application/rss+xml" href="/rss.xml" title="Ceeda Blog">${schema.map(s=>`<script type="application/ld+json">${json(s)}</script>`).join("")}</head><body id="top"><a class="skip" href="#main">Skip to content</a>${chrome.header}<main id="main">${content}</main>${chrome.footer}</body></html>`);
}
