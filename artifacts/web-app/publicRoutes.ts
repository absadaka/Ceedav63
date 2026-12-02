/** Server route classification mirrors the concrete routes in App.tsx.
 * Unknown suffixes must not inherit home metadata or a successful SPA response. */
export const PUBLIC_META: Record<string, { title: string; description: string }> = {
  "/contact": {
    title: "Contact Us — ceeda",
    description: "Contact the ceeda team for questions about workshop management software, plans or support. Send us a message and we will get back to you.",
  },
  "/": {
    title: "Ceeda - Auto Shops Software Management",
    description: "Streamline your auto workshop with ceeda — bookings, job cards, inspections, invoices, and team management in one platform. Built for garages in the UAE.",
  },
  "/pricing": {
    title: "Pricing — ceeda Garage Management Software",
    description: "Simple, transparent pricing for ceeda. From solo technicians to multi-bay workshops — find the plan that fits your garage.",
  },
  "/demo": {
    title: "Request a Product Demo — ceeda Workshop Software",
    description: "See how ceeda helps independent workshops manage bookings, jobs, customers and invoices. Share your details and request a preferred demo time in Dubai.",
  },
  "/features": {
    title: "Features — ceeda Garage Management Software",
    description: "Digital job cards, vehicle inspections, booking calendar, invoicing, parts inventory, and the ceeda technician app — all in one workshop platform.",
  },
  "/solutions": {
    title: "Solutions — ceeda for Every Workshop Type",
    description: "ceeda adapts to general repair shops, tyre centres, bodywork specialists, and fleet workshops. Discover how ceeda fits your business.",
  },
  "/about": {
    title: "About — ceeda",
    description: "Learn about ceeda — the team building the future of garage management software in the UAE and beyond.",
  },
  "/docs": {
    title: "Documentation — ceeda",
    description: "Getting started guides, tutorials, and help articles for ceeda garage management software.",
  },
  "/legal": {
    title: "Legal — ceeda",
    description: "Terms of service, privacy policy, and legal information for ceeda garage management software.",
  },
  "/register": {
    title: "Create Your Workshop Account — ceeda",
    description: "Create your ceeda workshop account. Set up your garage, add services, and choose a plan to manage bookings, jobs, and invoices in one place.",
  },
  "/auth": {
    title: "Sign In to Your Workshop — ceeda",
    description: "Sign in to ceeda to manage your workshop's bookings, job cards, customers, and invoices. New to ceeda? Create your workshop account.",
  },
};

export type RouteKind = "public" | "app" | "missing";
export function normalizePath(route: string) {
  return route.replace(/\/+$/, "") || "/";
}

export function routeKind(route: string): RouteKind {
  if (Object.hasOwn(PUBLIC_META, route)) return "public";
  if (/^\/auth\/.+$/.test(route)) return "app"; // existing OAuth/reset catch-all
  if (/^\/(?:dashboard|customers|clients|bookings|quotations|inspections|jobs|quick-repairs|express-jobs|invoices|team|logout)$/.test(route)) return "app";
  if (/^\/(?:customers|vehicles|bookings|quotations|inspections|jobs|quick-repairs|express-jobs|invoices)\/[^/]+$/.test(route)) return "app";
  if (/^\/express-jobs\/history\/[^/]+$/.test(route)) return "app";
  if (/^\/settings(?:\/(?:business|hours|services|team|sales|reporting|billing|comms|support))?$/.test(route)) return "app";
  if (/^\/account\/(?:security|sessions|devices)$/.test(route)) return "app";
  if (/^\/[^/]+\/(?:login|logout|forgot-password|reset-password|verify-email|accept-invite|re-auth)$/.test(route)) return "app";
  if (/^\/[^/]+\/account\/(?:security|sessions|devices)$/.test(route)) return "app";
  return "missing";
}

const escape = (text: string) => text.replace(/[&"<]/g, c => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;" })[c]!);

export function injectMeta(html: string, route: string, kind = routeKind(route)) {
  const meta = PUBLIC_META[route] ?? (kind === "missing"
    ? { title: "Page not found — ceeda", description: "This page does not exist or has been moved. Return to the Ceeda website." }
    : { title: "Workshop — ceeda", description: "Sign in to your Ceeda workshop workspace." });
  const canonical = Object.hasOwn(PUBLIC_META, route) ? `https://getceeda.com${route}` : undefined;
  const noindex = kind !== "public" || route === "/auth";
  const image = "https://getceeda.com/opengraph.jpg";
  const tags = [
    `<title>${escape(meta.title)}</title>`,
    `<meta name="description" content="${escape(meta.description)}" />`,
    ...(canonical ? [`<link rel="canonical" href="${canonical}" />`, `<meta property="og:url" content="${canonical}" />`] : []),
    ...(noindex ? ['<meta name="robots" content="noindex, follow" />'] : []),
    '<meta property="og:type" content="website" />',
    '<meta property="og:site_name" content="Ceeda" />',
    '<meta property="og:locale" content="en_AE" />',
    `<meta property="og:title" content="${escape(meta.title)}" />`,
    `<meta property="og:description" content="${escape(meta.description)}" />`,
    `<meta property="og:image" content="${image}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${escape(meta.title)}" />`,
    `<meta name="twitter:description" content="${escape(meta.description)}" />`,
    `<meta name="twitter:image" content="${image}" />`,
  ].join("\n");
  return html
    .replace(/<title>[^<]*<\/title>/gi, "")
    .replace(/<meta\s+name="(?:description|robots)"[^>]*>/gi, "")
    .replace(/<link\s+rel="canonical"[^>]*>/gi, "")
    .replace(/<meta\s+property="og:[^"]*"[^>]*>/gi, "")
    .replace(/<meta\s+name="twitter:[^"]*"[^>]*>/gi, "")
    // The application offer belongs to home, not missing/private pages.
    .replace(/<script type="application\/ld\+json" id="ld-software-application">[\s\S]*?<\/script>/g, match => route === "/" ? match : "")
    .replace("</head>", `${tags}\n</head>`);
}
