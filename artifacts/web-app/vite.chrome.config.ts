import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";

// Builds the shared public chrome (src/layouts/public-chrome) for non-SPA public pages.
//   client: dist/public-chrome/client/public-chrome.{js,css}  (served at /public-chrome/)
//   ssr:    dist/public-chrome/ssr/render.mjs                  (imported by publicChrome.ts)
const ssr = process.env.CHROME_SSR === "1";
const root = import.meta.dirname;

/** Keep the chrome bundle from leaking into blog/article styling:
 *  tokens declared on :root move to [data-public-chrome], and every utility
 *  rule is nested under the chrome wrapper. */
function scopeChromeCss(): Plugin {
  return {
    name: "scope-public-chrome-css",
    enforce: "post",
    generateBundle(_options, bundle) {
      for (const asset of Object.values(bundle)) {
        if (asset.type !== "asset" || !asset.fileName.endsWith(".css")) continue;
        let css = String(asset.source).replace(/:root,:host|:host,:root|:root/g, "[data-public-chrome]");
        const start = css.indexOf("@layer utilities{");
        if (start >= 0) {
          let depth = 0, i = start + "@layer utilities".length;
          for (; i < css.length; i++) {
            if (css[i] === "{") depth++;
            else if (css[i] === "}" && --depth === 0) break;
          }
          const open = start + "@layer utilities{".length;
          css = css.slice(0, open) + ":where([data-public-chrome]){" + css.slice(open, i) + "}" + css.slice(i);
        }
        asset.source = css;
      }
    },
  };
}

export default defineConfig({
  root,
  base: "/public-chrome/",
  plugins: [react(), tailwindcss(), scopeChromeCss()],
  publicDir: false,
  resolve: { alias: { "@": path.resolve(root, "src") }, dedupe: ["react", "react-dom"] },
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  // The preview watcher inherits NODE_ENV=development. This standalone bundle
  // embeds production React, so its JSX must never call the dev-only jsxDEV.
  esbuild: { jsxDev: false },
  logLevel: "warn",
  build: ssr
    ? {
        ssr: path.resolve(root, "src/layouts/public-chrome/render.tsx"),
        outDir: path.resolve(root, "dist/public-chrome/ssr"),
        emptyOutDir: true,
        rollupOptions: { output: { entryFileNames: "render.mjs" } },
      }
    : {
        outDir: path.resolve(root, "dist/public-chrome/client"),
        emptyOutDir: true,
        cssCodeSplit: false,
        rollupOptions: {
          input: path.resolve(root, "src/layouts/public-chrome/entry.tsx"),
          output: { entryFileNames: "public-chrome.js", assetFileNames: "public-chrome[extname]", chunkFileNames: "public-chrome-[name].js" },
        },
      },
});
