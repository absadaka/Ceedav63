// Same public brand artwork used by the workshop's CarBrandLogo component.
// Fixed host and a restricted slug prevent user-controlled URL fetching.
const cache = new Map<string, { until: number; bytes: Buffer | null }>();
export async function reportCarLogo(make: string): Promise<Buffer | null> {
  const aliases: Record<string,string> = { mercedes:"mercedes-benz", "mercedes benz":"mercedes-benz", "range rover":"land-rover", "general motors":"gm", vw:"volkswagen" };
  const name = make.trim().toLowerCase();
  const slug = aliases[name] || name.replace(/\s+/g, "-");
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) return null;
  const saved = cache.get(slug);
  if (saved && saved.until > Date.now()) return saved.bytes;
  let bytes: Buffer | null = null;
  try {
    const response = await fetch(`https://raw.githubusercontent.com/filippofilip95/car-logos-dataset/master/logos/optimized/${slug}.png`, { signal: AbortSignal.timeout(2500), redirect: "error" });
    if (response.ok && Number(response.headers.get("content-length") || 0) <= 512000) {
      const data = Buffer.from(await response.arrayBuffer());
      if (data.length <= 512000 && data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) bytes = data;
    }
  } catch { /* Branding is optional: never block a customer's report on an unavailable logo. */ }
  if (cache.size >= 200) cache.clear();
  cache.set(slug, { until: Date.now() + (bytes ? 86400000 : 60000), bytes });
  return bytes;
}
