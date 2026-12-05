import type { Request } from "express";

const WEBSITE_ORIGINS = new Set(["https://getceeda.com", "https://www.getceeda.com"]);

/** localStorage sessions are origin-bound: return to the trusted browser origin that started billing. */
export function billingReturnOrigin(req: Pick<Request, "get">, env = process.env): string {
  const origin = req.get("origin");
  if (env.REPLIT_DEPLOYMENT === "1") {
    return origin && WEBSITE_ORIGINS.has(origin) ? origin : "https://getceeda.com";
  }
  // Never return preview billing to production, even when APP_URL still names the live site.
  const preview = env.REPLIT_DEV_DOMAIN ? `https://${env.REPLIT_DEV_DOMAIN}` : "http://localhost:80";
  return preview;
}
