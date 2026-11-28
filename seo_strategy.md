# SEO Strategy — CEEDA

## Product
CEEDA is a multi-tenant B2B SaaS platform for automotive workshop management (bookings, quotations, job cards, invoices, WhatsApp, team management). Target markets: UAE, Saudi Arabia, and the broader GCC/MENA region.

## In scope
- Public marketing pages: `/`, `/pricing`, `/features`, `/solutions`, `/docs`, `/about`, `/legal`, `/demo`
- Public editorial pages: `/blog`, `/blog/about`, `/blog/category/:category`, `/blog/:slug`
- `/register` (public conversion entry point, intended to be indexable and included in the sitemap)
- `/auth` (public sign-in entry point, intended to be crawlable but `noindex, follow`; not in the sitemap). The same noindex policy covers `/auth/*` reset and callback URLs, which should not appear in search results.
- Source-detectable WCAG 2.2 Level A/AA accessibility across these public surfaces.

## Out of scope
- Authenticated tenant app pages (`/:tenant/admin/*`, `/:tenant/account/*`, `/dashboard`, `/jobs`, etc.)
- Platform admin console (`/admin-console/**`)
- Tenant auth shell pages (`/:tenant/login`, `/:tenant/logout`, etc.)
- Technician mobile app, mockup sandbox, internal email-preview utilities, and private transactional documents.

## Target audience
- Automotive workshop owners and managers in the GCC/MENA region
- Primarily Arabic and English speakers; current public page language is English.

## Primary keywords
- Automotive workshop management software
- Workshop management system UAE / Dubai / Saudi Arabia
- Auto repair shop software
- Workshop billing software

## Content strategy
- Product/feature and workshop-type marketing content with public signup and demo conversion paths.
- Public documentation and practical editorial guidance for workshop owners (operations, job flow, bookings, estimates, invoicing, and growth).
- Public content should be readable and shareable by search, social-preview, and AI retrieval agents; no intentional AI-crawler exclusion is documented.

## Rendering and discovery architecture
- Marketing: **React + Vite / Wouter SPA**, served by `artifacts/web-app/server.ts`. The Express server injects per-route metadata for all requests and separate static body snapshots only for recognized crawler user agents; ordinary visitors mount React into an empty root.
- Blog: published CMS catalog rendered to full HTML by `blogRuntime.ts`; Astro builds static blog About/draft pages and discovery artifacts. Shared public header/footer comes from `PublicChrome.tsx` via its SSR/client bundles.
- `mountBlog()` precedes marketing static serving and owns `/robots.txt`, `/sitemap.xml`, `/rss.xml`, and `/llms.txt`. The similarly named assets in `public/` are not the authoritative served discovery files under this server.
- Canonical public origin emitted by source: `https://getceeda.com`. Deployment-only redirects move old `ceeda.me` and `www.ceeda.me` hosts to this origin.

## Dismissed categories
- (None yet)
