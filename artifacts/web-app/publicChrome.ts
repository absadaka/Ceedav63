import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Shared public header/footer for server-rendered public pages (the blog).
 * Markup comes from the same React components the SPA uses
 * (src/layouts/public-chrome/PublicChrome.tsx), server-rendered from the
 * `chrome:build` SSR bundle, then re-mounted client-side by the client bundle so
 * auth-aware actions, the Features dropdown and the mobile menu behave identically.
 *
 * Pages place three markers; applyPublicChrome() fills them:
 *   <!--public-chrome:head-->  <!--public-chrome:header-->  <!--public-chrome:footer-->
 */
export const CHROME_MARKERS = {
  head: "<!--public-chrome:head-->",
  header: "<!--public-chrome:header-->",
  footer: "<!--public-chrome:footer-->",
} as const;

// Same font request as index.html so the logo (Dubai) and UI text (Inter) match the SPA.
export const PUBLIC_FONTS_HREF = "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Dubai:wght@300;400;500;700&family=Baloo+Da+2:wght@400;500;600;700;800&display=swap";

type Renderer = (route: string) => { header: string; footer: string };
let cached: { key: string; render: Renderer } | undefined;

export function chromeDir(root: string) { return path.join(root, "dist", "public-chrome"); }

async function loadRenderer(root: string): Promise<Renderer> {
  const file = path.join(chromeDir(root), "ssr", "render.mjs");
  if (!existsSync(file)) throw new Error("Public chrome bundle is missing. Run `pnpm run chrome:build`.");
  const key = `${file}:${statSync(file).mtimeMs}`; // picks up dev rebuilds without a restart
  if (cached?.key !== key) {
    const mod = await import(pathToFileURL(file).href + "?v=" + encodeURIComponent(key));
    cached = { key, render: mod.renderPublicChromeMarkup as Renderer };
  }
  return cached.render;
}

export function publicChromeHead() {
  // Match the SPA shell: preload the font CSS, apply asynchronously, and retain a no-JS fallback.
  return `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="preload" as="style" href="${PUBLIC_FONTS_HREF}"><link rel="stylesheet" href="${PUBLIC_FONTS_HREF}" media="print" onload="this.media='all'"><noscript><link rel="stylesheet" href="${PUBLIC_FONTS_HREF}"></noscript><link rel="stylesheet" href="/public-chrome/public-chrome.css"><script type="module" src="/public-chrome/public-chrome.js"></script>`;
}

export async function renderPublicChrome(root: string, route: string) {
  const { header, footer } = (await loadRenderer(root))(route);
  return {
    head: publicChromeHead(),
    // display:contents keeps the header's `sticky` relative to the page, not the wrapper.
    header: `<div id="ceeda-public-header" data-public-chrome="header" style="display:contents">${header}</div>`,
    footer: `<div id="ceeda-public-footer" data-public-chrome="footer" style="display:contents">${footer}</div>`,
  };
}

export async function applyPublicChrome(html: string, root: string, route: string) {
  const chrome = await renderPublicChrome(root, route);
  return html
    .replace(CHROME_MARKERS.head, () => chrome.head)
    .replace(CHROME_MARKERS.header, () => chrome.header)
    .replace(CHROME_MARKERS.footer, () => chrome.footer);
}
