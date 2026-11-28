# Public pages: shared header and footer

## Search discovery sources

`mountBlog()` in `blogServer.ts` handles `/robots.txt` and `/sitemap.xml`
before marketing static files or the SPA catch-all. The active robots source
is `blog/pages/robots.txt.ts`. The sitemap starts with
`blog/pages/sitemap.xml.ts` and its authoritative indexable public page list,
`STATIC_PAGES` in `blog/lib/site.ts`; `blogRuntime.ts` refreshes the blog entries
from the published catalog. Copies in `public/` are fallback assets, not the
served policy. Test the mounted routes, not just those copies.

`/register` is indexable and included in the sitemap. `/auth` and its subroutes
must remain crawlable to expose the server-rendered `noindex, follow` metadata,
but must not appear in the sitemap.

Every public surface (home, features, pricing, demo, legal, blog index, blog
categories, blog articles, blog About, dev draft previews) uses ONE header/footer:

    src/layouts/public-chrome/PublicChrome.tsx   <- the only source of truth

Do not copy, approximate or restyle this markup anywhere else.

## How it reaches each surface

| Surface | How |
|---|---|
| React public pages | `src/public-render.tsx` renders the same page components and `PublicLayout` as the SPA, for every user agent. The client mounts the SPA for interactions. |
| Runtime blog (index, categories, live CMS articles) | `blogRuntime.ts` calls `renderPublicChrome()` (`publicChrome.ts`). Full article HTML + chrome are in the first response. |
| Static Astro blog pages (About, dev drafts) | `blog/layouts/Base.astro` emits `<!--public-chrome:head|header|footer-->` markers; `blogServer.ts` fills them with `applyPublicChrome()`. |

`pnpm run chrome:build` (run automatically by `blog:build`, `blog:build:preview`, `dev`, `build`)
produces `dist/public-chrome/ssr/render.mjs` (server markup) and
`dist/public-chrome/client/public-chrome.{js,css}` (served at `/public-chrome/`).
In development the blog watcher rebuilds it when `src/layouts/public-chrome` changes.

On blog pages the server markup is the signed-out state; the client bundle re-mounts
the same components so auth-aware actions (Dashboard / Log out), the Features dropdown
and the mobile menu behave exactly as on the SPA. Links do full page loads, so `/blog`,
`/features`, `/auth` etc. are always routed by the server (the SPA never swallows `/blog`;
the SPA nav uses a plain `<a href="/blog">`).

## CSS isolation rules

- `public-chrome.css` has no Tailwind preflight. Tokens (`src/styles/tokens.css`) are
  re-scoped from `:root` to `[data-public-chrome]` and utilities are nested under
  `:where([data-public-chrome])` at build time, so nothing resets article styles.
- `blog/styles/blog.css` holds article/listing styles only. Element rules are scoped to
  `:where(#main)`; never add header/footer styles there.
- Shared tokens/elevation helpers live in `src/styles/tokens.css` and `src/styles/elevate.css`,
  imported by both `src/index.css` and the chrome bundle.

## Adding a new public page

- Public SPA page: route it inside `PublicLayout` in `App.tsx`, add it to
  `src/public-render.tsx` and `PUBLIC_META` in `publicRoutes.ts`. Private deep
  links must be listed in `routeKind`; unknown paths return a server-rendered 404,
  `noindex`, and no canonical instead of inheriting home metadata.
- Public SSR: development loads the renderer through Vite (including live
  edits); production builds it with `public:build` as part of `build`.
  Pricing reads `/api/plans` and `/api/pricing-content` through the existing API
  service on each request, then seeds the browser's pricing queries with the
  same data. API outages return a retryable 503, never an old catalog.
- Server-rendered/non-SPA page: include `chrome.head` in `<head>`, `chrome.header` before
  `<main id="main">`, `chrome.footer` after, using `renderPublicChrome(root, route)`;
  or emit the three markers and pass the HTML through `applyPublicChrome()`.
- Run `pnpm run test:blog` (includes `tests/public-chrome.test.ts`).
- Run `pnpm run test:public-rendering` for content completeness, retrieval-agent
  parity, live pricing, fragment destinations, and app/404 route coverage.
