# SEO Strategy — CEEDA

## Product
CEEDA is a multi-tenant B2B SaaS platform for automotive workshop management (bookings, quotations, job cards, invoices, WhatsApp, team management). Target markets: UAE, Saudi Arabia, and the broader GCC/MENA region.

## In scope
- Public marketing pages: `/`, `/pricing`, `/features`, `/solutions`, `/docs`, `/about`, `/legal`
- `/register` (public conversion entry point, indexable and included in the sitemap)
- `/auth` (public sign-in entry point, crawlable but `noindex, follow`; not in the sitemap). The same noindex policy covers `/auth/*` reset and callback URLs, which should not appear in search results.

## Out of scope
- Authenticated tenant app pages (`/:tenant/admin/*`, `/:tenant/account/*`, `/dashboard`, `/jobs`, etc.)
- Platform admin console (`/admin-console/**`)
- Tenant auth shell pages (`/:tenant/login`, `/:tenant/logout`, etc.)

## Target audience
- Automotive workshop owners and managers in the GCC/MENA region
- Primarily Arabic and English speakers

## Primary keywords
- Automotive workshop management software
- Workshop management system UAE / Dubai / Saudi Arabia
- Auto repair shop software
- Workshop billing software

## Rendering mode
- **SPA (React + Vite / Wouter)** — visitors render client-side. The Express server injects per-route metadata and static body content for known public routes when crawlers request them; visitors receive the empty root for React to mount.

## Dismissed categories
- (None yet)
