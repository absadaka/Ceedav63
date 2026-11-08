import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { blogCatalogUrl, serveRuntimeBlog } from "../blogRuntime";

test("catalog routing isolates preview and uses the verified public origin in production", () => {
  assert.equal(blogCatalogUrl(false), "http://127.0.0.1:80/api/public/blog");
  assert.equal(blogCatalogUrl(true), "https://getceeda.com/api/public/blog");
});

test("production blog index, article and feeds render the published catalog", async () => {
  const output = mkdtempSync(path.join(tmpdir(), "blog-runtime-"));
  mkdirSync(path.join(output, "blog"));
  writeFileSync(path.join(output, "blog/index.html"), "<header>Ceeda</header><footer>Ceeda</footer>");
  writeFileSync(path.join(output, "sitemap.xml"), '<urlset><url><loc>https://getceeda.com/</loc></url></urlset>');
  const previousFetch = globalThis.fetch;
  const deployed = process.env.REPLIT_DEPLOYMENT;
  process.env.REPLIT_DEPLOYMENT = "1";
  const post = {
    title: "Live article", slug: "live-article", description: "Published content",
    category: "Operations", author: "Ceeda Team", pubDate: "2026-11-01", updatedDate: "2026-11-01",
    heroImage: "/images/blog/example.webp", heroAlt: "Example", ogTitle: "", ogDescription: "",
    html: "<h1>Live article</h1><p>Full article text</p>", body: "Full article text", readingTime: 1, faq: [],
  };
  try {
    let calls = 0;
    globalThis.fetch = (async url => {
      assert.equal(url, "https://getceeda.com/api/public/blog");
      calls++;
      return new Response(JSON.stringify([post]), { headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    for (const route of ["/blog", "/blog/live-article", "/blog/category/operations", "/sitemap.xml", "/rss.xml", "/llms.txt"]) {
      let body = "";
      const res = { set: () => res, type: () => res, send: (value: string) => { body = value; }, status: () => res };
      await serveRuntimeBlog({ path: route, headers: { host: "untrusted.example" } } as never, res as never, output, path.resolve(path.dirname(new URL(import.meta.url).pathname), ".."));
      assert.match(body, /Live article|live-article/);
      if (route === "/blog/live-article") assert.match(body, /Full article text/);
    }
    assert.equal(calls, 6, "Every request fetches fresh published content");
    globalThis.fetch = (async () => { throw new Error("Unavailable"); }) as typeof fetch;
    let status = 200;
    let body = "";
    const res = { status: (value: number) => { status = value; return res; }, set: () => res, type: () => res, send: (value: string) => { body = value; } };
    await serveRuntimeBlog({ path: "/blog" } as never, res as never, output, path.resolve(path.dirname(new URL(import.meta.url).pathname), ".."));
    assert.equal(status, 503);
    assert.match(body, /temporarily unavailable/);
    assert.doesNotMatch(body, /Live article/);
  } finally {
    globalThis.fetch = previousFetch;
    if (deployed === undefined) delete process.env.REPLIT_DEPLOYMENT;
    else process.env.REPLIT_DEPLOYMENT = deployed;
    rmSync(output, { recursive: true, force: true });
  }
});
