import { resolve4 } from "node:dns/promises";
import { BlockList, isIPv4 } from "node:net";
import { get } from "node:https";
import { marked } from "marked";
import type { Draft } from "./content";

// Resolve and pin a public IPv4 address on every hop: never allow an imported
// document to reach loopback, private networks, metadata services or DNS rebinding.
const blocked = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24],
  ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) blocked.addSubnet(address, prefix);

export function imageDownloadUrl(source: string) {
  const url = new URL(source);
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443"))
    throw new Error("Use a public HTTPS image link.");
  if (["pexels.com", "www.pexels.com"].includes(url.hostname)) {
    const id = url.pathname.match(/^\/photo\/[^/]*-(\d+)\/?$/)?.[1];
    if (!id) throw new Error("Use a Pexels photo link, not a search page.");
    return new URL(`https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&cs=tinysrgb&w=1600`);
  }
  return url;
}

export async function downloadImage(source: string, signal: AbortSignal, hop = 0): Promise<Buffer> {
  if (hop > 3) throw new Error("Too many image redirects.");
  const url = imageDownloadUrl(source);
  const addresses = isIPv4(url.hostname) ? [url.hostname] : await resolve4(url.hostname);
  signal.throwIfAborted();
  if (!addresses.length || addresses.some(address => blocked.check(address)))
    throw new Error("Only public image servers are allowed.");
  return new Promise((resolve, reject) => {
    const request = get(url, {
      signal,
      lookup: ((_host: string, options: { all?: boolean }, callback: Function) =>
        options.all ? callback(null, [{ address: addresses[0], family: 4 }]) : callback(null, addresses[0], 4)) as any,
      headers: { Accept: "image/jpeg,image/png,image/webp", "User-Agent": "Ceeda-Blog-Image-Importer/1.0" },
    }, response => {
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400 && response.headers.location) {
        response.destroy();
        downloadImage(new URL(response.headers.location, url).href, signal, hop + 1).then(resolve, reject);
        return;
      }
      if (status !== 200) { response.destroy(); reject(new Error(`Image server returned HTTP ${status}.`)); return; }
      if (!/^image\/(?:jpeg|png|webp)(?:;|$)/i.test(response.headers["content-type"] ?? "")) {
        response.destroy(); reject(new Error("Link is not a JPG, PNG or WebP image. Upload the image manually.")); return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > 8 * 1024 * 1024) { response.destroy(new Error("Image exceeds 8 MB.")); return; }
        chunks.push(chunk);
      });
      response.on("end", () => resolve(Buffer.concat(chunks)));
      response.on("error", reject);
    });
    request.on("error", reject);
  });
}

/** Source tables stay internal; only successfully downloaded images enter prose. */
export async function importLinkedImages(
  input: Draft, sourceText: string, save: (data: Buffer) => Promise<string>,
  download = downloadImage,
) {
  const draft = { ...input };
  const imageWarnings: string[] = [];
  const replacements = new Map<string, string>();
  const sources = new Set<string>();
  let importedImages = 0;
  const deadline = Date.now() + 30_000;
  const getImage = async (source: string, label: string): Promise<string | null> => {
    if (source.startsWith("/api/public/blog/images/") || source.startsWith("/images/blog/")) return source;
    if (sources.has(source)) return replacements.get(source) ?? null;
    sources.add(source);
    if (sources.size > 16) { imageWarnings.push(`${label}: maximum 16 linked images per import; upload this image manually.`); return null; }
    try {
      if (Date.now() >= deadline) throw new Error("Import time limit reached. Upload this image manually.");
      const data = await download(source, AbortSignal.timeout(Math.min(8000, deadline - Date.now())));
      const stored = await save(data);
      replacements.set(source, stored);
      importedImages++;
      return stored;
    } catch (error) {
      imageWarnings.push(`${label}: ${error instanceof Error ? error.message : "Download failed."}`);
      return null;
    }
  };
  if (draft.heroImage) draft.heroImage = await getImage(draft.heroImage, "Cover image") ?? "";

  // Only interpret numbered image tables in recognized editorial handoffs.
  if (/^##\s+Admin form fields\s*$/im.test(sourceText)) {
    for (const row of sourceText.split(/\r?\n/)) {
      const cells = row.split("|").map(cell => cell.trim());
      if (!/^\d+$/.test(cells[1] ?? "") || cells.length < 6) continue;
      const number = cells[1];
      const isHero = /\bhero\b/i.test(cells[2]);
      const marker = new RegExp(`<!--[^>]*\\bIMAGE\\s+${number}\\b[^>]*-->`, "i");
      if (!isHero && !marker.test(draft.body)) continue;
      const url = cells[3].match(/https:\/\/[^\s|<>`)]+/)?.[0];
      if (!url) { imageWarnings.push(`Image ${number}: local file is not included in the Markdown. Upload it manually.`); continue; }
      const stored = await getImage(url, `Image ${number}`);
      if (!stored) continue;
      const alt = cells[4].replace(/^`|`$/g, "").replace(/[\r\n[\]]/g, "");
      if (isHero) { draft.heroImage = stored; draft.heroAlt ||= alt; }
      else draft.body = draft.body.replace(marker, () => `![${alt}](${stored})`);
    }
  }
  // Use Markdown's parser for inline and reference-style images; ordinary
  // links are never followed. HTML image sources are supported as well.
  const sourcesToImport = new Set<string>();
  const tokens = marked.lexer(draft.body);
  marked.walkTokens(tokens, token => {
    if (token.type === "image") sourcesToImport.add(token.href);
  });
  for (const match of draft.body.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi))
    sourcesToImport.add(match[1]);
  for (const source of sourcesToImport) {
    const stored = await getImage(source, "Article image");
    if (stored) draft.body = draft.body.split(source).join(stored);
  }
  return { ...draft, imageWarnings, importedImages };
}
