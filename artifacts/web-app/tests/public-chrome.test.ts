import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderPublicChrome, applyPublicChrome, CHROME_MARKERS } from "../publicChrome";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("shared chrome renders the main-site header and footer", async () => {
  const { head, header, footer } = await renderPublicChrome(root, "/blog/some-article");
  // Same logo, nav, feature names and auth actions as PublicLayout.
  assert.match(header, /ceeda<span[^>]*>»<\/span>/);
  for (const label of ["Features", "Solutions", "Pricing", "Blog", "Book a demo", "Sign in", "Create your shop"]) assert.match(header, new RegExp(`>${label}<`));
  assert.match(header, /href="\/blog"[^>]*data-testid="link-nav-blog"/);
  assert.match(header, /<header class="sticky top-0/);
  for (const label of ["Product", "Solutions", "Legal", "Terms of Service", "Privacy Policy", "Subscribe"]) assert.match(footer, new RegExp(label));
  assert.match(footer, /OneShift Technologies/);
  for (const url of ["https://www.facebook.com/getceeda", "https://www.instagram.com/getceeda/", "https://www.tiktok.com/@getceeda", "https://www.youtube.com/@getceeda", "https://x.com/getceeda"]) {
    assert.ok(footer.includes(`href="${url}"`), `Footer links to ${url}`);
  }
  assert.match(footer, /Subscribe[\s\S]*<\/form>[\s\S]*aria-label="Follow Ceeda on social media"/);
  assert.match(footer, /target="_blank" rel="noopener noreferrer"/);
  assert.match(head, /\/public-chrome\/public-chrome\.css/);
  assert.match(head, /family=Dubai/);
  // The SPA source still holds the feature names the menu shows.
  const src = readFileSync(path.join(root, "src/layouts/public-chrome/PublicChrome.tsx"), "utf8");
  assert.match(src, /"Job Cards"/); assert.match(src, /"Express"/);
});

test("chrome markers are replaced and no legacy blog chrome remains", async () => {
  const html = await applyPublicChrome(`<head>${CHROME_MARKERS.head}</head><body>${CHROME_MARKERS.header}<main id="main"><p>x</p></main>${CHROME_MARKERS.footer}</body>`, root, "/blog");
  assert.doesNotMatch(html, /public-chrome:/);
  assert.match(html, /id="ceeda-public-header"/);
  assert.match(html, /id="ceeda-public-footer"/);
  assert.doesNotMatch(html, /site-header|site-footer|mobile-menu/);
});

test("chrome CSS is scoped and cannot reset article styles", () => {
  const css = readFileSync(path.join(root, "dist/public-chrome/client/public-chrome.css"), "utf8");
  assert.doesNotMatch(css, /:root/);
  assert.match(css, /@layer utilities\{:where\(\[data-public-chrome\]\)\{/);
  // No global element resets (preflight) outside the chrome wrapper.
  const unscoped = css.replace(/\[data-public-chrome\] [a-z0-9]+/g, "");
  assert.doesNotMatch(unscoped, /(^|[},])(html|body|h1|h2|p|ul|ol|img|a|button|input)\s*[{,]/);
});

test("standalone chrome never calls development-only JSX in production React", () => {
  const js = readFileSync(path.join(root, "dist/public-chrome/client/public-chrome.js"), "utf8");
  assert.doesNotMatch(js, /\bjsxDEV\b/, "Preview rebuilds must use production-compatible JSX");
});

test("static blog surfaces (About, dev draft) ship the shared chrome in the first response", async () => {
  const express = (await import("express")).default;
  const { mountBlog } = await import("../blogServer");
  for (const [development, route] of [[false, "/blog/about"], [true, "/blog/hello-world"]] as const) {
    const app = express();
    mountBlog(app, root, development);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    try {
      const { port } = server.address() as { port: number };
      const html = await (await fetch(`http://127.0.0.1:${port}${route}`)).text();
      assert.match(html, /id="ceeda-public-header"[\s\S]*Create your shop/);
      assert.match(html, /id="ceeda-public-footer"[\s\S]*Terms of Service/);
      assert.doesNotMatch(html, /public-chrome:(head|header|footer)/);
      assert.match(html, /<main id="main">[\s\S]*<h1/);
      assert.equal((html.match(/<h1(?:\s|>)/g) ?? []).length, 1);
      const css = await fetch(`http://127.0.0.1:${port}/public-chrome/public-chrome.css`);
      assert.equal(css.status, 200);
    } finally { server.close(); }
  }
});
