import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

const root = import.meta.dirname;
export default defineConfig({
  root,
  base: "/",
  plugins: [react()],
  publicDir: false,
  resolve: {
    alias: {
      "@": path.resolve(root, "src"),
      "@assets": path.resolve(root, "../../attached_assets"),
    },
    dedupe: ["react", "react-dom"],
  },
  build: {
    ssr: path.resolve(root, "src/public-render.tsx"),
    outDir: path.resolve(root, "dist/public-ssr"),
    emptyOutDir: true,
    rollupOptions: { output: { entryFileNames: "render.mjs" } },
  },
});
