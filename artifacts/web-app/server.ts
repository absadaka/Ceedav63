/**
 * Shared public-page SSR for all visitors, plus the authenticated SPA shell.
 * Development uses Vite's SSR loader; production uses the public:build bundle.
 * Blog rendering/discovery remains owned by mountBlog.
 */
import express from "express";
import { createServer } from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mountBlog } from "./blogServer";
import { canonicalRedirect } from "./canonicalRedirect";
import { injectMeta, routeKind, normalizePath } from "./publicRoutes";
import { renderPublicResponse, type PublicRenderer } from "./publicRendering";

const root = path.dirname(fileURLToPath(import.meta.url));
const isDev = process.env.NODE_ENV !== "production";
const PORT = Number(process.env.PORT);

if (!Number.isInteger(PORT) || PORT <= 0) throw new Error("A valid PORT environment variable is required.");

const app = express();
const httpServer = createServer(app);
app.use(canonicalRedirect(process.env.REPLIT_DEPLOYMENT === "1"));
mountBlog(app, root, isDev);

let getTemplate: (url: string) => Promise<string>;
let render: PublicRenderer;
let fixStack: ((error: Error) => void) | undefined;

if (isDev) {
  const { createServer: createViteServer } = await import("vite");
  const vite = await createViteServer({
    configFile: path.resolve(root, "vite.config.ts"),
    server: {
      middlewareMode: true,
      hmr: {
        server: httpServer,
        ...(process.env.REPLIT_DEV_DOMAIN
          ? { host: process.env.REPLIT_DEV_DOMAIN, protocol: "wss", clientPort: 443 }
          : {}),
      },
    },
    appType: "custom",
  });
  app.use(vite.middlewares);
  getTemplate = async (url) => {
    const html = await vite.transformIndexHtml(url, fs.readFileSync(path.join(root, "index.html"), "utf8"));
    // SSR content is styled before the application JS executes.
    return html.replace("</head>", '<link rel="stylesheet" href="/src/index.css"></head>');
  };
  render = async (route, pricing) => (await vite.ssrLoadModule("/src/public-render.tsx")).renderPublicPage(route, pricing);
  fixStack = error => vite.ssrFixStacktrace(error);
} else {
  const dist = path.join(root, "dist/public");
  app.use(express.static(dist, { index: false }));
  const template = fs.readFileSync(path.join(dist, "index.html"), "utf8");
  getTemplate = async () => template;
  render = (await import(pathToFileURL(path.join(root, "dist/public-ssr/render.mjs")).href)).renderPublicPage;
}

// Assets are served above; never disguise a missing asset or unknown URL as home.
app.use(async (req, res, next) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.sendStatus(404);
    return;
  }
  try {
    const route = normalizePath(req.path);
    const kind = routeKind(route);
    const template = injectMeta(await getTemplate(req.originalUrl), route, kind);
    const result = await renderPublicResponse(template, route, kind, render);
    res.status(result.status).set({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      ...(result.status === 503 ? { "Retry-After": "30" } : {}),
      ...(kind !== "public" ? { "X-Robots-Tag": "noindex, follow" } : {}),
    }).end(result.html);
  } catch (error) {
    if (error instanceof Error) fixStack?.(error);
    next(error);
  }
});

httpServer.listen(PORT, "0.0.0.0", () => {
  console.info(`ceeda web-app server listening on port ${PORT}`);
});
