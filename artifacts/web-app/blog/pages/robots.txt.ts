import type { APIRoute } from "astro";
import { SITE } from "../lib/site";

const bots = ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "PerplexityBot", "Google-Extended", "Bingbot", "Applebot-Extended"];

export const GET: APIRoute = () => {
  const body = [
    "User-agent: *",
    ...bots.map(b => `User-agent: ${b}`),
    "Allow: /",
    "Disallow: /api/",
    "Disallow: /dashboard",
    "Disallow: /auth",
    "",
    "Disallow: /jobs",
    "Disallow: /customers",
    "Disallow: /invoices",
    "Disallow: /quotations",
    "Disallow: /settings",
    "Disallow: /account",
    "Disallow: /admin-console",
    "Disallow: /*/login",
    "Disallow: /*/reset-password",
    `Sitemap: ${SITE}/sitemap.xml`,
    "",
  ].join("\n");
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
