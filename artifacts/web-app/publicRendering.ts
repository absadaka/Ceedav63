import type { RouteKind } from "./publicRoutes";
import { fetchPublicPlans, fetchPublicPricingContent, type PublicPricing } from "./src/lib/public-pricing";

export type PublicRenderer = (route: string, pricing?: PublicPricing) => string | Promise<string>;

// Fixed trusted origin, never the incoming Host header, and no visitor credentials.
// Uses the existing API process rather than opening another database connection pool.
export function publicApiOrigin(deployed = process.env.REPLIT_DEPLOYMENT === "1") {
  return deployed ? "https://getceeda.com" : "http://127.0.0.1:80";
}

export async function loadPublicPricing(origin = publicApiOrigin()): Promise<PublicPricing> {
  const [plans, content] = await Promise.all([
    fetchPublicPlans(`${origin}/api/plans`),
    fetchPublicPricingContent(`${origin}/api/pricing-content`),
  ]);
  return { plans, content };
}

/** Same response for browsers, search bots, and retrieval agents; no UA gate. */
export async function renderPublicResponse(
  template: string,
  route: string,
  kind: RouteKind,
  render: PublicRenderer,
  loadPricing = loadPublicPricing,
) {
  if (kind === "app") return { status: 200, html: template };
  let pricing: PublicPricing | undefined;
  if (route === "/pricing") {
    try {
      pricing = await loadPricing();
    } catch (error) {
      console.error("[public-pricing]", error instanceof Error ? error.message : "Catalog unavailable");
      return {
        status: 503,
        html: template.replace('<div id="root"></div>', '<div id="root"><main><h1>Pricing temporarily unavailable</h1><p>We couldn’t load current pricing. Please try again shortly.</p><a href="/demo">Contact sales</a></main></div>'),
      };
    }
  }
  const body = await render(route, pricing);
  // Escape '<' so catalog text cannot terminate this non-executable JSON script.
  const data = pricing
    ? `<script type="application/json" id="public-pricing-data">${JSON.stringify(pricing).replace(/</g, "\\u003c")}</script>`
    : "";
  return {
    status: kind === "missing" ? 404 : 200,
    html: template.replace('<div id="root"></div>', () => `<div id="root" data-ssr="true">${body}</div>${data}`),
  };
}
