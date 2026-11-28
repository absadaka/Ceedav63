import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import express from "express";
import { mountBlog } from "../blogServer";
import { SITE, STATIC_PAGES } from "../blog/lib/site";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// All named crawlers share the wildcard group. Apply longest-match precedence
// (Allow wins ties), including robots wildcards used for tenant auth routes.
function crawlAllowed(robots: string, route: string) {
  const matches = [...robots.matchAll(/^(Allow|Disallow):\s*(\S+)/gm)]
    .map(([, action, pattern]) => ({
      action,
      specificity: pattern.replace(/[*$]/g, "").length,
      regex: new RegExp("^" + pattern.split("*").map(part =>
        part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")),
    }))
    .filter(rule => rule.regex.test(route))
    .sort((a, b) => b.specificity - a.specificity || Number(b.action === "Allow") - Number(a.action === "Allow"));
  return !matches.length || matches[0].action === "Allow";
}

for (const development of [false, true]) {
  test(`mounted ${development ? "preview" : "production"} discovery uses the generated policy`, async () => {
    const app = express();
    mountBlog(app, root, development);
    // Mirror the real server order: public assets and catch-all come later.
    app.use(express.static(path.join(root, "public")));
    app.use((_req, res) => res.send("SPA fallback"));
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const originalFetch = globalThis.fetch;
    // Test runtime sitemap delivery without depending on a database/API server.
    globalThis.fetch = ((input, init) => String(input).endsWith("/api/public/blog")
      ? Promise.resolve(Response.json([]))
      : originalFetch(input, init)) as typeof fetch;
    try {
      const response = await fetch(origin + "/robots.txt");
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type")!, /text\/plain/);
      const robots = await response.text();
      const output = path.join(root, "dist", development ? "blog-preview" : "blog-production");
      assert.equal(robots, readFileSync(path.join(output, "robots.txt"), "utf8"));
      // These names distinguish the active generator from the marketing asset.
      for (const bot of ["*", "GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "PerplexityBot", "Google-Extended", "Bingbot", "Applebot-Extended"]) {
        assert.ok(robots.includes(`User-agent: ${bot}\n`), bot);
      }
      assert.doesNotMatch(robots, /^Disallow:\s*\/auth(?:\/|\s|$)/m);
      for (const route of ["/register", "/auth", "/auth/login", "/auth/forgot-password", "/auth/reset-password", "/auth/callback", "/auth/workshop/login", "/auth/workshop/reset-password"]) {
        assert.equal(crawlAllowed(robots, route), true, route);
      }
      for (const route of ["/api/private", "/dashboard", "/jobs", "/customers", "/invoices", "/quotations", "/settings", "/account", "/admin-console", "/garage/login", "/garage/reset-password"]) {
        assert.equal(crawlAllowed(robots, route), false, route);
      }
      assert.ok(robots.includes(`Sitemap: ${SITE}/sitemap.xml`));
      const sitemapResponse = await fetch(origin + "/sitemap.xml");
      assert.equal(sitemapResponse.status, 200);
      assert.match(sitemapResponse.headers.get("content-type")!, /application\/xml/);
      for (const sitemap of [await sitemapResponse.text(), readFileSync(path.join(output, "sitemap.xml"), "utf8")]) {
        const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
        assert.equal(urls.filter(url => url === SITE + "/register").length, 1);
        for (const page of STATIC_PAGES) assert.ok(urls.includes(SITE + page), page);
        assert.ok(urls.every(url => !new URL(url).pathname.startsWith("/auth")));
        assert.ok(urls.every(url => new URL(url).origin === SITE));
      }
    } finally {
      globalThis.fetch = originalFetch;
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
}
