import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { publicChromeHead, PUBLIC_FONTS_HREF } from "../publicChrome";
import { loadDemoFonts } from "../src/lib/demo-fonts";

test("global SPA styles and shell do not request demo fonts", () => {
  const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /@import\s+(?:url\()?["']?https?:/);
  const shell = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.doesNotMatch(shell, /DM[+ ]Sans|Space[+ ]Grotesk/);
  const page = readFileSync(new URL("../src/pages/public/DemoPage.tsx", import.meta.url), "utf8");
  assert.match(page, /useEffect\(\(\) => loadDemoFonts\(\), \[\]\)/);
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(app, /lazy\(\(\) => import\("@\/pages\/public\/DemoPage"\)\)/);
  assert.match(app, /path="\/demo"\s+component=\{DemoPage\}/);
});

test("demo fonts load without blocking and are removed on route exit", () => {
  const links: any[] = [];
  const doc = {
    createElement(tag: string) {
      assert.equal(tag, "link");
      const link: any = { remove: () => links.splice(links.indexOf(link), 1) };
      return link;
    },
    head: { appendChild: (link: unknown) => links.push(link) },
  } as unknown as Document;

  const cleanup = loadDemoFonts(doc);
  assert.equal(links.length, 1);
  const link = links[0];
  assert.equal(link.rel, "stylesheet");
  assert.equal(link.media, "print");
  assert.match(link.href, /family=DM\+Sans/);
  assert.match(link.href, /family=Space\+Grotesk/);
  assert.match(link.href, /display=swap/);
  link.onload();
  assert.equal(link.media, "all");
  cleanup();
  assert.equal(links.length, 0);
  assert.equal(link.onload, null);

  // An early exit (including React StrictMode's effect replay) also cleans up.
  loadDemoFonts(doc)();
  assert.equal(links.length, 0);
});

test("SPA and server-rendered blog font styles are nonblocking with no-JS fallbacks", () => {
  const shell = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  for (const html of [shell, publicChromeHead()]) {
    assert.ok(html.includes(`<link rel="preload" as="style" href="${PUBLIC_FONTS_HREF}">`));
    assert.ok(html.includes(`<link rel="stylesheet" href="${PUBLIC_FONTS_HREF}" media="print" onload="this.media='all'">`));
    assert.ok(html.includes(`<noscript><link rel="stylesheet" href="${PUBLIC_FONTS_HREF}"></noscript>`));
    const scripted = html.replace(/<noscript>[\s\S]*?<\/noscript>/g, "");
    const fontStyles = [...scripted.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*fonts\.googleapis\.com[^>]*>/g)];
    assert.equal(fontStyles.length, 1);
    assert.match(fontStyles[0][0], /media="print"/);
    assert.match(fontStyles[0][0], /display=swap/);
  }
});
