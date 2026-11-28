/** Production account links must not trust forwarded headers or an old APP_URL. */
export function authSiteUrl(env = process.env): string {
  if (env.REPLIT_DEPLOYMENT === "1") return "https://www.getceeda.com";
  if (env.REPLIT_DEV_DOMAIN) return `https://${env.REPLIT_DEV_DOMAIN}`;
  return "http://localhost:80";
}
export function workshopAuthPath(slug: string, page: string): string {
  return `/${encodeURIComponent(slug)}/${page}`;
}
