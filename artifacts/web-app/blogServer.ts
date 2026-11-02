import express from "express";
import { existsSync, watch } from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { serveRuntimeBlog } from "./blogRuntime";

/** Serve identical generated HTML to browsers and crawlers; no React shell. */
export function mountBlog(app: express.Express, root: string, development: boolean) {
  const output = path.join(root, "dist", development ? "blog-preview" : "blog-production");
  if (!existsSync(path.join(output, "blog/index.html"))) {
    throw new Error("Blog output is missing. Run the appropriate blog build before starting the website.");
  }
  let buildError = false;
  if (development) {
    let running = false, queued = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const build = () => {
      if (running) { queued = true; return; }
      running = true;
      const child = spawn("pnpm", ["run", "blog:build:preview"], { cwd: root, stdio: "inherit" });
      const done = (failed: boolean) => {
        running = false;
        buildError = failed;
        if (queued) { queued = false; build(); }
      };
      child.once("error", () => done(true));
      child.once("exit", code => done(code !== 0));
    };
    for (const relative of ["blog", "content/blog", "public/images/blog", "blog-public", "astro.config.mjs"]) {
      const directory = path.join(root, relative);
      if (!existsSync(directory)) continue;
      const watcher = watch(directory, { recursive: true }, () => {
        clearTimeout(timer);
        timer = setTimeout(build, 400);
      });
      watcher.unref();
    }
  }

  const discovery = new Set(["/robots.txt", "/sitemap.xml", "/rss.xml", "/llms.txt"]);
  app.get("/blog-assets/editor.css", (_req,res) => res.sendFile(path.join(root,"blog/styles/blog.css")));
  app.use("/blog-assets", express.static(path.join(output, "blog-assets"), { index: false }));
  app.use("/blog/blog-assets", express.static(path.join(output, "blog-assets"), { index: false }));
  app.use(async (req, res, next) => {
    const isBlog = req.path === "/blog" || req.path.startsWith("/blog/");
    if (!isBlog && !discovery.has(req.path)) return next();
    if (req.method !== "GET" && req.method !== "HEAD") return res.sendStatus(405);
    res.setHeader("Cache-Control", development ? "no-store" : "public, max-age=0, must-revalidate");
    if (buildError) return res.status(503).type("text/plain").send("Blog content could not be built. Check the content validation error in the server log.");
    const routePath=req.path.replace(/\/+$/,"");
    if(routePath!=="/robots.txt" && routePath!=="/blog/about" && !(development && routePath==="/blog/hello-world")) {
      return serveRuntimeBlog(req,res,output);
    }
    if (discovery.has(req.path)) {
      const file = path.join(output, req.path.slice(1));
      if (!existsSync(file)) return res.status(503).send("Blog discovery file is not available.");
      return res.sendFile(file);
    }
    const route = req.path.replace(/\/+$/, "");
    // A blog page is /blog or exactly one slug, never an arbitrary filesystem path.
    if (!/^\/blog(?:\/(?:category\/)?[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(route)) {
      return res.status(404).type("text/html").send('<!doctype html><html lang="en"><title>Not found — Ceeda</title><meta name="robots" content="noindex"><h1>Page not found</h1><a href="/blog">Back to articles</a></html>');
    }
    const file = path.join(output, route.slice(1), "index.html");
    if (!existsSync(file)) return res.status(404).type("text/html").send('<!doctype html><html lang="en"><title>Article not found — Ceeda</title><meta name="robots" content="noindex"><h1>Article not found</h1><a href="/blog">Back to articles</a></html>');
    return res.sendFile(file);
  });
  // Do not expose old built HTML through static fallback (including encoded URL paths).
  // Only assets are public; every article must go through the live published catalog.
  app.use("/_astro", express.static(path.join(output,"_astro"), { index: false, redirect: false }));
}
