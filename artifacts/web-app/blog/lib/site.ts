export const SITE = "https://getceeda.com";
export const LOGO = SITE + "/blog/blog-assets/ceeda-logo.svg";
export const CATEGORIES = [
  "Garage Management",
  "Operations",
  "Customer Experience",
  "Finance & Invoicing",
  "Marketing & Growth",
  "Product Updates",
] as const;
export type Category = (typeof CATEGORIES)[number];
export const catSlug = (c: string) => c.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
// Public marketing pages of the existing site (no app/auth URLs).
export const STATIC_PAGES = ["/", "/features", "/solutions", "/pricing", "/demo", "/about", "/docs", "/legal"];
export const fmtDate = (d: Date) => d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
export const isoDate = (d: Date) => d.toISOString().slice(0, 10);
