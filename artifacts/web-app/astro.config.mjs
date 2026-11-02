import { defineConfig } from "astro/config";
import mdx from "@astrojs/mdx";
import sharp from "sharp";
import path from "node:path";

const includeDrafts = process.env.BLOG_INCLUDE_DRAFTS === "1";

function textOf(node) {
  if (!node) return "";
  if (node.type === "text") return node.value;
  return (node.children || []).map(textOf).join("");
}
function slugify(s) {
  return s.toLowerCase().trim().replace(/[^a-z0-9\s-]/g, "").replace(/\s+/g, "-").replace(/-+/g, "-");
}
function h(tag, props, children) {
  return { type: "element", tagName: tag, properties: props || {}, children: children || [] };
}
function t(value) { return { type: "text", value }; }

// Heading ids, key-takeaways box, scrollable tables, inline TOC after Key Takeaways.
function rehypeCeeda() {
  return async (tree) => {
    async function prepareImages(node) {
      if (node.type === "element" && node.tagName === "img") {
        const { src, alt } = node.properties;
        if (!/^\/images\/blog\/[^?]+\.webp$/.test(String(src)) || !String(alt ?? "").trim()) {
          throw new Error("Article images need descriptive alt text and a local /images/blog/*.webp path.");
        }
        const folder = path.resolve("public/images/blog");
        const file = path.resolve("public", String(src).slice(1));
        if (!file.startsWith(folder + path.sep)) throw new Error("Article image must stay inside public/images/blog.");
        const meta = await sharp(file).metadata();
        Object.assign(node.properties, { width: meta.width, height: meta.height, loading: "lazy", decoding: "async" });
      }
      for (const child of node.children ?? []) await prepareImages(child);
    }
    await prepareImages(tree);
    const used = new Set();
    const toc = [];
    const kids = tree.children;
    function labelChecklist(node) {
      if (node.type === "element" && node.tagName === "li") {
        for (const child of node.children ?? []) {
          if (child.type === "element" && child.tagName === "input" && child.properties?.type === "checkbox") {
            child.properties.ariaLabel = textOf(node).trim();
            child.properties.disabled = true;
          }
        }
      }
      for (const child of node.children ?? []) labelChecklist(child);
    }
    labelChecklist(tree);
    for (const node of kids) {
      if (node.type !== "element") continue;
      if (node.tagName === "h2" || node.tagName === "h3") {
        let id = node.properties.id || slugify(textOf(node)) || "section";
        let base = id, n = 1;
        while (used.has(id)) id = base + "-" + n++;
        used.add(id);
        node.properties.id = id;
        if (node.tagName === "h2") toc.push({ id, text: textOf(node) });
      }
    }
    for (let i = 0; i < kids.length; i++) {
      const node = kids[i];
      if (node.type === "element" && node.tagName === "table") {
        kids[i] = h("div", { className: ["table-wrap"], tabIndex: 0, role: "region", ariaLabel: "Scrollable table" }, [node]);
      }
    }
    let ktIndex = -1;
    kids.forEach((node, i) => {
      if (node.type === "element" && node.tagName === "blockquote" && /^key takeaways/i.test(textOf(node).trim())) {
        node.properties.className = ["key-takeaways"];
        if (ktIndex < 0) ktIndex = i;
      }
    });
    if (toc.length) {
      const nav = h("nav", { className: ["toc"], ariaLabel: "Table of contents" }, [
        h("p", { className: ["toc-title"] }, [t("In this article")]),
        h("ol", {}, toc.map((x) => h("li", {}, [h("a", { href: "#" + x.id }, [t(x.text)])]))),
      ]);
      kids.splice(ktIndex + 1, 0, nav);
    }
  };
}

export default defineConfig({
  root: ".",
  srcDir: "./blog",
  publicDir: "./blog-public",
  outDir: includeDrafts ? "./dist/blog-preview" : "./dist/blog-production",
  site: "https://getceeda.com",
  output: "static",
  trailingSlash: "ignore",
  build: { format: "directory" },
  integrations: [mdx()],
  markdown: { gfm: true, smartypants: false, rehypePlugins: [rehypeCeeda] },
  vite: { define: { "import.meta.env.BLOG_INCLUDE_DRAFTS": JSON.stringify(includeDrafts ? "1" : "") } },
});
