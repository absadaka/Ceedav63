// Verifies article #1 source + built HTML. Run after a production build:
//   node blog/scripts/test-article.mjs
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const brief = readFileSync("../../attached_assets/01-auto-repair-shop-workflow_1793585292115.md", "utf8");
const s = brief.indexOf("# Auto Repair Shop Workflow: The 8 Stages of Every Job\n", brief.indexOf("## 6. ARTICLE TEXT"));
const section6 = brief.slice(s, brief.indexOf("\n---\n\n## 7.")).replace(/^# .*\n\n/, "").trimEnd();

const md = readFileSync("content/blog/auto-repair-shop-workflow.md", "utf8");
const body = md.replace(/^---[\s\S]*?\n---\n\n/, "");
const stripped = body.replace(/<figure[\s\S]*?<\/figure>\n\n/g, "").replace(/^!\[[^\]]*\]\([^)]*\)\n\n/gm, "").trimEnd();
let ok = 0; const t = (name, fn) => { fn(); ok++; console.log("ok -", name); };

t("markdown body is section 6 word for word (only asset blocks inserted)", () => assert.equal(stripped, section6));

const html = readFileSync("dist/blog-production/blog/auto-repair-shop-workflow/index.html", "utf8");
const words = (x) => x.replace(/&#39;|&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu).map((w) => w.replace(/[.]+$/, ""));
const prose = html.slice(html.indexOf('<div class="prose">'), html.indexOf('<ul class="tags"'))
  .replace(/<nav class="toc"[\s\S]*?<\/nav>/, "").replace(/<figure[\s\S]*?<\/figure>/g, "").replace(/<[^>]+>/g, " ");
const mdText = section6.replace(/^\d+\. /gm, "").replace(/^\|[-| ]+\|$/gm, "").replace(/[*#>|]/g, " ").replace(/- \[ \]/g, " ");
t("rendered article text equals section 6 words in order", () => assert.deepEqual(words(prose), words(mdText)));

const count = (re) => (html.match(re) || []).length;
t("exactly one H1 = title", () => { assert.equal(count(/<h1[ >]/g), 1); assert.match(html, /<h1>Auto Repair Shop Workflow: The 8 Stages of Every Job<\/h1>/); });
t("title tag exact (no brand suffix)", () => assert.match(html, /<title>Auto Repair Shop Workflow: The 8 Stages of Every Job<\/title>/));
t("meta + OG + twitter", () => {
  assert.match(html, /name="description" content="Every car in your shop moves through 8 stages, from booking to delivery. Learn what to track at each one so no job, hour or invoice slips through."/);
  assert.match(html, /property="og:title" content="The 8 Stages of Every Auto Repair Job \(and Where Money Leaks\)"/);
  assert.match(html, /property="og:image" content="https:\/\/getceeda.com\/images\/blog\/auto-repair-shop-workflow-og.webp"/);
  assert.match(html, /og:image:width" content="1200"/); assert.match(html, /og:image:height" content="630"/);
  assert.match(html, /rel="canonical" href="https:\/\/getceeda.com\/blog\/auto-repair-shop-workflow"/);
  assert.match(html, /name="twitter:card" content="summary_large_image"/);
});
t("FAQ rendered once, 5 visible H3 questions", () => {
  assert.equal(count(/<h2 id="faq">/g), 1); assert.equal(count(/Frequently asked questions<\/h2>/g), 0);
  const faqHtml = html.slice(html.indexOf('<h2 id="faq">'), html.indexOf('<h2 id="the-bottom-line">'));
  assert.equal(count.call(null, /x^/), 0); assert.equal((faqHtml.match(/<h3/g) || []).length, 5);
  assert.ok(html.indexOf('<h2 id="faq">') < html.indexOf('<h2 id="the-bottom-line">'));
});
const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
t("JSON-LD BlogPosting, FAQPage, BreadcrumbList match brief", () => {
  const blocks = [...brief.slice(brief.indexOf("## 7.")).matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
  const by = (arr, ty) => arr.find((x) => x["@type"] === ty);
  const bp = by(ld, "BlogPosting"), sb = by(blocks, "BlogPosting");
  for (const k of ["headline", "description", "image", "datePublished", "dateModified", "author", "mainEntityOfPage", "keywords", "articleSection"]) assert.deepEqual(bp[k], sb[k], k);
  assert.equal(bp.publisher.logo.url, "https://getceeda.com/blog/blog-assets/ceeda-logo.svg");
  assert.ok(bp.wordCount > 1500 && bp.wordCount < 2100, "wordCount " + bp.wordCount);
  assert.deepEqual(by(ld, "FAQPage").mainEntity, by(blocks, "FAQPage").mainEntity);
  assert.deepEqual(by(ld, "BreadcrumbList").itemListElement, by(blocks, "BreadcrumbList").itemListElement);
});
t("images: WebP, alt, dims, lazy except eager hero", () => {
  const imgs = [...html.matchAll(/<img [^>]*>/g)].map((m) => m[0]);
  assert.equal(imgs.length, 4);
  assert.match(imgs[0], /auto-repair-shop-workflow-hero.webp/); assert.match(imgs[0], /width="1600"/); assert.match(imgs[0], /loading="eager"/); assert.match(imgs[0], /fetchpriority="high"/);
  for (const [i, f, w, h] of [[1, "8-stage-service-job-flow-diagram", 1600, 900], [2, "vehicle-check-in-photos-garage", 1200, 800], [3, "finished-car-waiting-invoice", 1200, 800]]) {
    assert.match(imgs[i], new RegExp(f + ".webp")); assert.match(imgs[i], new RegExp('width="' + w + '"')); assert.match(imgs[i], new RegExp('height="' + h + '"'));
    assert.match(imgs[i], /loading="lazy"/); assert.match(imgs[i], /alt="[^"]{20,}"/);
  }
});
t("HTML diagram, key takeaways box, TOC after it, dates", () => {
  assert.equal(count(/<ol class="flow"/g), 1); assert.equal(count(/class="leak-after"/g), 3);
  const kt = html.indexOf('class="key-takeaways"'), toc = html.indexOf('class="toc"');
  assert.ok(kt > 0 && toc > kt && toc < html.indexOf('<h2 id="what-is-an-auto-repair-shop-workflow">'));
  assert.match(html, /datetime="2026-09-27">Sep 27, 2026<\/time> · Last updated/);
  assert.equal(count(/<table>/g), 2); assert.equal(count(/<thead>/g), 2);
});
t("sitemap, rss, llms include article; no draft", () => {
  for (const f of ["sitemap.xml", "rss.xml", "llms.txt"]) {
    const x = readFileSync("dist/blog-production/" + f, "utf8");
    assert.match(x, /blog\/auto-repair-shop-workflow/); assert.doesNotMatch(x, /hello-world/);
  }
});
console.log(`\n${ok} checks passed`);
