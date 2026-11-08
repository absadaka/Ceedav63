import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { importDocument, normalizeDraft } from "./content";
import { downloadImage, imageDownloadUrl, importLinkedImages } from "./remoteImages";

test("Pexels photo pages resolve to image CDN, not arbitrary page HTML", () => {
  assert.match(imageDownloadUrl("https://www.pexels.com/photo/red-car-376361/").href, /^https:\/\/images\.pexels\.com\/photos\/376361\//);
  for (const url of ["http://example.com/a.jpg", "https://user:pass@example.com/a", "https://example.com:8443/a"])
    assert.throws(() => imageDownloadUrl(url));
});
test("network fetch blocks private and loopback destinations", async () => {
  for (const host of ["127.0.0.1", "169.254.169.254", "10.0.0.1", "192.168.1.1", "0.0.0.0"])
    await assert.rejects(downloadImage(`https://${host}/image.jpg`, AbortSignal.timeout(1000)), /public image servers/);
});
test("winter handoff imports six photos and flags the unattached animation", async () => {
  const text = readFileSync(new URL("../../../../../attached_assets/02-winter-car-maintenance-checklist_1794107534864.md", import.meta.url), "utf8");
  let count = 0;
  const result = await importLinkedImages(await importDocument("winter.md", Buffer.from(text)), text,
    async () => `/api/public/blog/images/${++count}.webp`, async () => Buffer.from("image"));
  assert.equal(result.importedImages, 6);
  assert.equal(result.heroImage, "/api/public/blog/images/1.webp");
  assert.equal((result.body.match(/!\[/g) ?? []).length, 5);
  assert.equal(result.imageWarnings.length, 1);
  assert.match(result.imageWarnings[0], /Image 2: local file/);
  assert.doesNotMatch(result.body, /Admin form fields|pexels\.com/);
});
test("deduplicates cover, Markdown/reference and HTML sources; failures do not discard prose", async () => {
  const source = "https://example.com/photo.jpg";
  const draft = normalizeDraft({ title: "Test", heroImage: source, body: `![Image](${source})\n\n![Ref][photo]\n\n[photo]: ${source}\n\n<img src="${source}" alt="HTML">\n\n![Bad](https://bad.example/a.jpg)\n\nKeep this text` });
  const result = await importLinkedImages(draft, "", async () => "/api/public/blog/images/saved.webp",
    async url => { if (url.includes("bad.example")) throw new Error("HTTP 404"); return Buffer.from("image"); });
  assert.equal(result.importedImages, 1);
  assert.equal(result.imageWarnings.length, 1);
  assert.match(result.body, /Keep this text/);
  assert.ok(!result.body.includes(source));
  assert.equal(result.heroImage, "/api/public/blog/images/saved.webp");
});
