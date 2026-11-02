import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mountBlog } from "../blogServer";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function withBlog(development: boolean, run: (origin: string) => Promise<void>) {
  const app = express();
  mountBlog(app, root, development);
  app.use((_req, res) => res.status(404).send("Not found"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address() as { port: number };
  try { await run(`http://127.0.0.1:${address.port}`); }
  finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
}

function schemas(html: string) {
  return [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/g)]
    .flatMap(match => {
      const data = JSON.parse(match[1]);
      return Array.isArray(data) ? data : data["@graph"] ?? [data];
    });
}

test("production pages are HTML, canonical, and hide the test draft", async () => {
  await withBlog(false, async origin => {
    for (const route of ["/blog", "/blog/about"]) {
      const response = await fetch(origin + route);
      assert.equal(response.status, 200);
      const html = await response.text();
      assert.match(html, /<html[^>]*lang="en"/);
      assert.match(html, /Run your garage smarter/i);
      assert.match(html, new RegExp(`https://getceeda.com${route}`));
      assert.doesNotMatch(html, /<div id="root"/);
      assert.doesNotMatch(html, /href="\/blog\/hello-world/);
      assert.equal((html.match(/<h1(?:\s|>)/g) ?? []).length, 1);
    }
    assert.equal((await fetch(origin + "/blog/hello-world")).status, 404);
    assert.equal((await fetch(origin + "/blog/unknown-article")).status, 404);
    assert.equal((await fetch(origin + "/blog/hello-world/index.html")).status, 404);
    for (const route of ["/sitemap.xml", "/rss.xml", "/llms.txt"]) {
      const response = await fetch(origin + route);
      assert.equal(response.status, 200, route);
      const text = await response.text();
      assert.doesNotMatch(text, /hello-world/);
      assert.match(text, /getceeda.com/);
    }
    const robots = await fetch(origin + "/robots.txt");
    assert.match(robots.headers.get("content-type")!, /text\/plain/);
    const text = await robots.text();
    for (const bot of ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "PerplexityBot", "Google-Extended", "Bingbot", "Applebot-Extended"]) assert.ok(text.includes(bot), bot);
    assert.match(text, /Sitemap: https:\/\/getceeda.com\/sitemap.xml/);
    const blog = await (await fetch(origin + "/blog")).text();
    const data = schemas(blog);
    assert.ok(data.some(item => item["@type"] === "Blog"));
    assert.ok(data.some(item => item["@type"] === "Organization"));
  });
});

test("preview draft contains article, table, checklist, FAQ and schema without JS", async () => {
  await withBlog(true, async origin => {
    const url = origin + "/blog/hello-world";
    const normal = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
    assert.equal(normal.status, 200);
    const html = await normal.text();
    assert.match(html, /noindex/);
    assert.match(html, /Key takeaways/i);
    assert.match(html, /<table/);
    assert.match(html, /type="checkbox"/);
    assert.match(html, /<h2[^>]*id=/);
    assert.match(html, /Table of contents|On this page/i);
    assert.match(html, /Try Ceeda Now/);
    const hero = html.match(/<img[^>]*fetchpriority="high"[^>]*>/)?.[0];
    assert.ok(hero, "Hero must be eager and high priority");
    assert.match(hero, /width="\d+"/);
    assert.match(hero, /height="\d+"/);
    assert.match(hero, /alt="[^"]+"/);
    const data = schemas(html);
    for (const type of ["BlogPosting", "BreadcrumbList", "FAQPage"]) assert.ok(data.some(item => item["@type"] === type), type);
    const faq = data.find(item => item["@type"] === "FAQPage");
    assert.equal(faq.mainEntity.length, 2);
    for (const question of faq.mainEntity) assert.ok(html.includes(question.name));
    const bot = await (await fetch(url, { headers: { "User-Agent": "GPTBot" } })).text();
    assert.equal(bot, html, "Bots and visitors must receive the same full article");
  });
});
