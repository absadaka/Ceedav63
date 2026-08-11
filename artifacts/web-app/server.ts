/**
 * Express server wrapping the Vite dev/static server.
 *
 * In development (NODE_ENV !== "production"):
 *   - Vite runs in middleware mode; the Express server owns the port.
 *   - robots.txt and sitemap.xml are served before Vite handles anything.
 *   - All HTML responses have per-route <title> and <meta> injected so that
 *     crawlers that do not execute JS still receive meaningful metadata.
 *
 * In production:
 *   - Static files are served from dist/public.
 *   - The SPA catch-all reads dist/public/index.html and injects per-route
 *     metadata before sending, so SSR bots see a complete <head>.
 */

import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDev = process.env.NODE_ENV !== "production";

const rawPort = process.env.PORT;
if (!rawPort) throw new Error("PORT environment variable is required.");
const PORT = Number(rawPort);
if (Number.isNaN(PORT) || PORT <= 0)
  throw new Error(`Invalid PORT value: "${rawPort}"`);

/* ─── Per-route metadata ──────────────────────────────────────────────────── */

interface RouteMeta {
  title: string;
  description: string;
  canonical: string;
  ogImage?: string;
}

const DEFAULT_OG_IMAGE = "https://www.ceeda.me/opengraph.jpg";

const ROUTE_META: Record<string, RouteMeta> = {
  "/": {
    title: "ceeda — Garage Management Software",
    description:
      "Streamline your auto workshop with ceeda — bookings, job cards, inspections, invoices, and team management in one platform. Built for garages in the UAE.",
    canonical: "https://www.ceeda.me/",
    ogImage: DEFAULT_OG_IMAGE,
  },
  "/pricing": {
    title: "Pricing — ceeda Garage Management Software",
    description:
      "Simple, transparent pricing for ceeda. From solo technicians to multi-bay workshops — find the plan that fits your garage.",
    canonical: "https://www.ceeda.me/pricing",
    ogImage: DEFAULT_OG_IMAGE,
  },
  "/features": {
    title: "Features — ceeda Garage Management Software",
    description:
      "Digital job cards, vehicle inspections, booking calendar, invoicing, parts inventory, and the ceeda technician app — all in one workshop platform.",
    canonical: "https://www.ceeda.me/features",
    ogImage: DEFAULT_OG_IMAGE,
  },
  "/solutions": {
    title: "Solutions — ceeda for Every Workshop Type",
    description:
      "ceeda adapts to general repair shops, tyre centres, bodywork specialists, and fleet workshops. Discover how ceeda fits your business.",
    canonical: "https://www.ceeda.me/solutions",
    ogImage: DEFAULT_OG_IMAGE,
  },
  "/about": {
    title: "About — ceeda",
    description:
      "Learn about ceeda — the team building the future of garage management software in the UAE and beyond.",
    canonical: "https://www.ceeda.me/about",
    ogImage: DEFAULT_OG_IMAGE,
  },
  "/docs": {
    title: "Documentation — ceeda",
    description:
      "Getting started guides, tutorials, and help articles for ceeda garage management software.",
    canonical: "https://www.ceeda.me/docs",
    ogImage: DEFAULT_OG_IMAGE,
  },
  "/legal": {
    title: "Legal — ceeda",
    description:
      "Terms of service, privacy policy, and legal information for ceeda garage management software.",
    canonical: "https://www.ceeda.me/legal",
    ogImage: DEFAULT_OG_IMAGE,
  },
};

const FALLBACK_META: RouteMeta = {
  title: "ceeda — Garage Management Software",
  description:
    "ceeda is a garage management platform for auto repair shops.",
  canonical: "https://www.ceeda.me",
  ogImage: DEFAULT_OG_IMAGE,
};

/* ─── HTML meta injection ─────────────────────────────────────────────────── */

function injectMeta(html: string, routePath: string): string {
  const meta = ROUTE_META[routePath] ?? FALLBACK_META;

  // Escape for safe insertion into HTML attribute values
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

  const tags = [
    `<title>${esc(meta.title)}</title>`,
    `<meta name="description" content="${esc(meta.description)}" />`,
    `<link rel="canonical" href="${esc(meta.canonical)}" />`,
    // Open Graph
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="ceeda" />`,
    `<meta property="og:title" content="${esc(meta.title)}" />`,
    `<meta property="og:description" content="${esc(meta.description)}" />`,
    `<meta property="og:url" content="${esc(meta.canonical)}" />`,
    `<meta property="og:image" content="${esc(meta.ogImage ?? DEFAULT_OG_IMAGE)}" />`,
    // Twitter / X card
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${esc(meta.title)}" />`,
    `<meta name="twitter:description" content="${esc(meta.description)}" />`,
    `<meta name="twitter:image" content="${esc(meta.ogImage ?? DEFAULT_OG_IMAGE)}" />`,
  ].join("\n    ");

  // Remove the generic <title> baked into index.html, then insert all tags
  // just before </head> so they appear before any existing tags.
  return html
    .replace(/<title>[^<]*<\/title>/, "")
    .replace("</head>", `  ${tags}\n  </head>`);
}

/* ─── Express app ─────────────────────────────────────────────────────────── */

const app = express();

// robots.txt — must be text/plain; served before Vite or static middleware
app.get("/robots.txt", (_req, res) => {
  const file = path.resolve(__dirname, "public/robots.txt");
  res.type("text/plain").sendFile(file);
});

// sitemap.xml — must be application/xml
app.get("/sitemap.xml", (_req, res) => {
  const file = path.resolve(__dirname, "public/sitemap.xml");
  res.type("application/xml").sendFile(file);
});

/* ─── Dev mode: Vite middleware ───────────────────────────────────────────── */

if (isDev) {
  const { createServer: createViteServer } = await import("vite");

  const vite = await createViteServer({
    configFile: path.resolve(__dirname, "vite.config.ts"),
    server: { middlewareMode: true },
    appType: "custom",
  });

  // Let Vite handle JS, CSS, HMR, and static assets from public/
  app.use(vite.middlewares);

  // Catch-all: serve the SPA shell with injected meta
  app.use(async (req, res, next) => {
    try {
      const rawTemplate = fs.readFileSync(
        path.resolve(__dirname, "index.html"),
        "utf-8",
      );
      // Vite applies its own transforms (e.g. HMR client injection)
      const template = await vite.transformIndexHtml(
        req.originalUrl,
        rawTemplate,
      );
      const html = injectMeta(template, req.path);
      res.status(200).set({ "Content-Type": "text/html" }).end(html);
    } catch (err) {
      // Let Vite fix the stack trace
      if (err instanceof Error) vite.ssrFixStacktrace(err);
      next(err);
    }
  });
} else {
  /* ─── Production mode: static files ─────────────────────────────────────── */

  const distDir = path.resolve(__dirname, "dist/public");

  app.use(
    express.static(distDir, {
      // Don't fall through to the SPA handler for actual files
      index: false,
    }),
  );

  // SPA catch-all with injected meta
  app.use((req, res) => {
    const template = fs.readFileSync(
      path.resolve(distDir, "index.html"),
      "utf-8",
    );
    const html = injectMeta(template, req.path);
    res.status(200).set({ "Content-Type": "text/html" }).end(html);
  });
}

/* ─── Start ───────────────────────────────────────────────────────────────── */

app.listen(PORT, "0.0.0.0", () => {
  console.log(`ceeda web-app server listening on port ${PORT}`);
});
