# SEO Strategy — CEEDA

## Product
CEEDA is a multi-tenant B2B SaaS platform for automotive workshop management (bookings, quotations, job cards, invoices, WhatsApp, team management). Target markets: UAE, Saudi Arabia, and the broader GCC/MENA region.

## In scope
- Public marketing pages: `/`, `/pricing`, `/features`, `/solutions`, `/docs`, `/about`, `/legal`
- `/register` and `/auth` (public-facing, relevant for crawlability)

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
- **SPA (React + Vite / Wouter)** — all pages rendered client-side. No SSR or SSG. Crawlers see an empty `<div id="root"></div>` from the initial HTML.

## Dismissed categories
- (None yet)
