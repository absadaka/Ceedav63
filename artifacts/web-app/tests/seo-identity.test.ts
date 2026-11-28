import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("homepage identifies Ceeda at the preferred domain", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /https?:\/\/(?:www\.)?ceeda\.me\b/);
  const schemas = [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)]
    .map(match => JSON.parse(match[1]));
  const website = schemas.flatMap(s => s["@graph"] ?? [s]).find(s => s["@type"] === "WebSite");
  assert.equal(website.name, "Ceeda");
  assert.equal(website.url, "https://getceeda.com/");
  assert.deepEqual(website.alternateName, ["getceeda.com"]);
  assert.match(html, /rel="canonical" href="https:\/\/getceeda.com\/"/);
});

test("fallback discovery files never advertise the retired domain", () => {
  for (const filename of ["sitemap.xml", "robots.txt", "llms.txt"]) {
    const text = readFileSync(new URL(`../public/${filename}`, import.meta.url), "utf8");
    assert.doesNotMatch(text, /https?:\/\/(?:www\.)?ceeda\.me\b/);
    assert.match(text, /https:\/\/getceeda\.com/);
  }
});

test("public SPA metadata does not advertise FAQs absent from the visible pricing page", () => {
  // The crawler-only PAGE_BODY snapshot is not visitor-visible FAQ content.
  // Keep FAQ schema out of the SPA shell and metadata injector.
  for (const filename of ["server.ts", "index.html"]) {
    const source = readFileSync(new URL(`../${filename}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /FAQPage|PRICING_FAQ_SCHEMA|ld-faq-page/);
  }
});
