import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import express from "express";
import { injectMeta, PUBLIC_META, normalizePath, routeKind } from "../publicRoutes";
import { loadPublicPricing, publicApiOrigin, renderPublicResponse, type PublicRenderer } from "../publicRendering";
import type { PublicPricing } from "../src/lib/public-pricing";

const root = new URL("../", import.meta.url);
const template = readFileSync(new URL("index.html", root), "utf8");
const { renderPublicPage } = await import(new URL("dist/public-ssr/render.mjs", root).href) as { renderPublicPage: PublicRenderer };
const pricing: PublicPricing = {
  plans: { plans: [
    { plan_key: "growth", name: "Growth Test", monthly_price: 49, annual_price: 490, description: "Busy workshops", badge: null, stripe_currency: "usd", features: ["100 jobs per month", "Customer history", "Growth extra"] },
    { plan_key: "professional", name: "Professional Test", monthly_price: 99, annual_price: 990, description: "Bigger teams", badge: "Popular", stripe_currency: "usd", features: ["500 jobs per month", "Customer history", "Professional extra"] },
    { plan_key: "enterprise", name: "Enterprise Test", monthly_price: null, annual_price: null, description: "Multiple locations", badge: null, features: ["Dedicated support"] },
  ] },
  content: {
    shared_features: [{ text: "Current shared feature", icon: "check" }],
    plan_features: { growth: [{ text: "Current growth feature", icon: "check" }] },
  },
};

const response = async (route: string, data = pricing) => {
  const kind = routeKind(route);
  return renderPublicResponse(injectMeta(template, route, kind), route, kind, renderPublicPage, async () => data);
};

test("every public page uses its visitor component in initial HTML", async () => {
  for (const route of Object.keys(PUBLIC_META)) {
    const result = await response(route);
    assert.equal(result.status, 200, route);
    assert.match(result.html, /<h1[\s>]/, route);
    assert.match(result.html, /data-ssr="true"/, route);
    assert.doesNotMatch(result.html, /<div id="root"><\/div>/, route);
    const body = await renderPublicPage(route, route === "/pricing" ? pricing : undefined);
    assert.ok(result.html.includes(body), `${route} contains the complete shared component output`);
  }
});

test("shared rendering delivers full content to retrieval agents and ordinary visitors", async () => {
  const app = express();
  app.use(async (req, res) => {
    const result = await response(req.path);
    res.status(result.status).type("html").send(result.html);
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  try {
    const { port } = server.address() as { port: number };
    for (const route of ["/features", "/docs", "/legal", "/pricing"]) {
      let first: string | undefined;
      for (const ua of ["Mozilla/5.0", "Googlebot", "GPTBot", "ChatGPT-User", "Claude-User", "Perplexity-User", ""]) {
        const result = await fetch(`http://127.0.0.1:${port}${route}`, { headers: { "User-Agent": ua } });
        assert.equal(result.status, 200);
        const html = await result.text();
        assert.match(html, /<h1[\s>]/);
        if (first) assert.equal(html, first, `${route} parity for ${ua}`);
        first = html;
      }
    }
  } finally { server.close(); }
});

test("digital check-in is discoverable on the features page", async () => {
  const result = await response("/features");
  assert.match(result.html, /id="digital-check-in"/);
  assert.match(result.html, /href="#digital-check-in"/);
  assert.match(result.html, /Capture the customer&#x27;s signature digitally/);
});

test("pricing includes current offers, allowances, custom plans and feature comparisons", async () => {
  const { html } = await response("/pricing");
  for (const value of ["Growth Test", "Professional Test", "Enterprise Test", "$49", "$99", "100 jobs per month", "500 jobs per month", "Current shared feature", "Current growth feature", "Professional extra", "Dedicated support"]) {
    assert.ok(html.includes(value), value);
  }
  assert.doesNotMatch(html, /ld-faq-page|Frequently asked questions|ISO 27001/);
  for (const key of ["growth", "professional"]) {
    assert.match(html, new RegExp(`data-testid="text-trial-${key}"[^>]*>\\s*7-day free trial`));
  }
  assert.doesNotMatch(html, /data-testid="text-trial-enterprise"/);
  const serialized = html.match(/id="public-pricing-data">([\s\S]*?)<\/script>/)![1];
  assert.deepEqual(JSON.parse(serialized), pricing);
  const updated = structuredClone(pricing);
  updated.plans.plans[0].name = "Renamed live plan";
  updated.plans.plans[0].monthly_price = 75;
  const changed = await response("/pricing", updated);
  assert.match(changed.html, /Renamed live plan/);
  assert.match(changed.html, /\$75/);
  assert.doesNotMatch(changed.html, /Growth Test/);
});

test("pricing data cannot break out of its JSON script or HTML text", async () => {
  const data = structuredClone(pricing);
  data.plans.plans[0].name = '</script><script>alert("xss")</script>';
  const { html } = await response("/pricing", data);
  assert.doesNotMatch(html, /<script>alert\("xss"\)<\/script>/);
  const serialized = html.match(/id="public-pricing-data">([\s\S]*?)<\/script>/)![1];
  assert.equal(JSON.parse(serialized).plans.plans[0].name, data.plans.plans[0].name);
});

test("all documentation and legal fragment destinations exist before JavaScript", async () => {
  for (const route of ["/docs", "/legal"]) {
    const { html } = await response(route);
    const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
    const links = [...html.matchAll(/href="([^"]*)#([^"]+)"/g)]
      .filter(m => m[1] === "" || m[1] === route).map(m => m[2]);
    assert.ok(links.length > 0);
    for (const id of links) assert.ok(ids.has(id), `${route}#${id} resolves in initial HTML`);
    if (route === "/docs") {
      for (const id of ["bookings", "service-jobs", "quick-repair", "inspections", "quotations", "invoices", "customers", "team", "settings", "mobile", "faq"]) assert.ok(ids.has(id), id);
      // Cover every declared sidebar subsection, not only the top-level modules.
      const source = readFileSync(new URL("src/pages/public/DocsPage.tsx", root), "utf8");
      for (const [, id] of source.matchAll(/\bid: "([^"]+)"/g)) assert.ok(ids.has(id), id);
    } else {
      assert.ok(ids.has("terms"));
      assert.ok(ids.has("privacy"));
      assert.ok(!ids.has("beta"));
      assert.doesNotMatch(html, /\bbeta\b|pre-release|experimental|indicative only|No charges will be applied to any account/i);
      assert.match(html, /Free Trial and Subscription Access/);
      assert.match(html, /7-day free trial/);
      assert.match(html, /view-only/);
      assert.match(html, /These Terms of Service govern/);
      assert.match(html, /Customer Data/);
      assert.match(html, /Privacy Policy/);
    }
  }
});

test("unknown paths return real 404 content without the home canonical", async () => {
  for (const route of ["/nonexistent-marketing-page", "/pricing/no-such-page", "/jobs/123/extra", "/settings/nope", "/missing.js", "/unknown/admin/nope"]) {
    const result = await response(route);
    assert.equal(result.status, 404, route);
    assert.match(result.html, /<h1[^>]*>Page not found<\/h1>/);
    assert.match(result.html, /name="robots" content="noindex, follow"/);
    assert.doesNotMatch(result.html, /rel="canonical"|property="og:url"|ld-software-application/);
    assert.match(result.html, /<title>Page not found — ceeda<\/title>/);
  }
});

test("all concrete app routes remain valid SPA deep links", async () => {
  const source = readFileSync(new URL("src/App.tsx", root), "utf8");
  for (const [, pattern] of source.matchAll(/<Route path="([^"]+)"/g)) {
    if (pattern.includes("*") || pattern.startsWith("/blog")) continue;
    const route = pattern.replace(":tenant", "example-shop").replace(":id", "123");
    assert.notEqual(routeKind(route), "missing", pattern);
  }
  for (const route of ["/dashboard", "/customers/123", "/settings/billing", "/account/security", "/example-shop/login", "/example-shop/reset-password", "/example-shop/accept-invite", "/example-shop/account/devices", "/auth/google/callback", "/auth/reset-password"]) {
    const result = await response(route);
    assert.equal(result.status, 200, route);
    assert.match(result.html, /<div id="root"><\/div>/);
    assert.match(result.html, /noindex, follow/);
    assert.doesNotMatch(result.html, /rel="canonical"/);
  }
  assert.equal(normalizePath("/pricing/"), "/pricing");
  assert.equal(normalizePath("/"), "/");
});

test("unavailable live pricing returns retryable 503 rather than stale offers", async () => {
  const result = await renderPublicResponse(injectMeta(template, "/pricing"), "/pricing", "public", renderPublicPage, async () => { throw new Error("Test outage"); });
  assert.equal(result.status, 503);
  assert.match(result.html, /Pricing temporarily unavailable/);
  assert.doesNotMatch(result.html, /Growth Test|14-day free trial on every plan|ld-faq-page/);
});

test("pricing fetch uses both current public APIs without forwarding credentials", async () => {
  const original = globalThis.fetch;
  const seen: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    seen.push(url);
    assert.equal(new Headers(init?.headers).has("cookie"), false);
    assert.equal(new Headers(init?.headers).has("x-session-token"), false);
    return Response.json(url.endsWith("/plans") ? pricing.plans : pricing.content);
  };
  try {
    assert.deepEqual(await loadPublicPricing("https://example.test"), pricing);
    assert.deepEqual(seen.sort(), ["https://example.test/api/plans", "https://example.test/api/pricing-content"]);
    globalThis.fetch = async () => new Response("Unavailable", { status: 503 });
    await assert.rejects(loadPublicPricing("https://example.test"));
  } finally { globalThis.fetch = original; }
  assert.equal(publicApiOrigin(true), "https://getceeda.com");
  assert.equal(publicApiOrigin(false), "http://127.0.0.1:80");
});

test("both runtime modes share SSR with no bot detection or independent snapshots", () => {
  const source = readFileSync(new URL("server.ts", root), "utf8");
  assert.match(source, /ssrLoadModule\("\/src\/public-render.tsx"\)/);
  assert.match(source, /dist\/public-ssr\/render.mjs/);
  assert.match(source, /renderPublicResponse\(template, route, kind, render\)/);
  assert.doesNotMatch(source, /BOT_UA|PAGE_BODY|isBot|user-agent/);
});
