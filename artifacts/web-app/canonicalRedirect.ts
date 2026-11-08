import type { RequestHandler } from "express";

const OLD_HOSTS = new Set(["ceeda.me", "www.ceeda.me"]);
export const PUBLIC_ORIGIN = "https://getceeda.com";

export function canonicalRedirect(enabled: boolean): RequestHandler {
  return (req, res, next) => {
    if (!enabled || !["GET", "HEAD"].includes(req.method)) return next();
    const host = (req.get("x-forwarded-host") ?? req.get("host") ?? "")
      .split(",")[0].trim().toLowerCase().replace(/:\d+$/, "");
    if (!OLD_HOSTS.has(host)) return next();
    // Concatenate onto a fixed origin, never resolve user input as a new URL.
    // Preserve encoded paths and query strings, including links to documents.
    const suffix = req.originalUrl.startsWith("/") ? req.originalUrl : `/${req.originalUrl}`;
    res.redirect(301, PUBLIC_ORIGIN + suffix);
  };
}
