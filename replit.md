# CEEDA — Automotive Workshop Management Platform

Multi-tenant B2B SaaS for automotive workshops. Covers bookings, quotations, job cards, invoices, WhatsApp, team management, public site, and platform admin.

## Architecture

```
ceeda/
├── artifacts/
│   ├── web-app/          # Public site + tenant app  (React+Vite, port $PORT, path: /)
│   ├── admin-console/    # Platform admin portal     (React+Vite, port $PORT, path: /admin-console/)
│   └── api-server/       # Express 5 REST API        (port 8080, path: /api/)
├── lib/
│   ├── db/               # Drizzle ORM schema + migrations (PostgreSQL)
│   ├── api-spec/         # OpenAPI 3.1 contract (source of truth)
│   ├── api-zod/          # Auto-generated Zod schemas + typed fetch client
│   └── api-client-react/ # Generated React Query hooks
├── scripts/              # Utility scripts
├── .env.example          # Environment variable template
└── README.md
```

## Stack

| Layer       | Tech |
|---|---|
| Frontend    | React 19, Vite, Tailwind CSS v4, shadcn/Radix UI, wouter, TanStack Query |
| Backend     | Express 5, TypeScript, tsx |
| Database    | PostgreSQL 16, Drizzle ORM |
| Auth        | JWT + HTTP-only cookies, Google OAuth, Magic links (planned) |
| Payments    | Stripe (Checkout Sessions) — via Replit integration (`stripeClient.ts`), auto-creates payment link on invoice creation, webhook at `/api/stripe/webhook` |
| Email       | Resend SDK — sends from `info@ceeda.me` (env: `RESEND_API_KEY`, `EMAIL_FROM_DOMAIN`) |
| SMS/WhatsApp | Twilio SDK — SMS & WhatsApp via `api-server/src/services/sms.ts` (env: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `TWILIO_WHATSAPP_NUMBER`). Per-tenant config in `integrations` table. |
| Monorepo    | pnpm workspaces |

## Design System

- **Font**: Inter via Google Fonts (`index.html` preconnect + stylesheet link)
- **Accent**: Indigo `#6366F1` — `--primary: 239 84% 67%`
- **Border**: `#EAECF0` — `--border: 221 13% 91%`
- **Tenant sidebar**: White with border (`--sidebar: 0 0% 100%`)
- **Admin sidebar**: Gray-900 dark (`--sidebar: 221 39% 11%`)
- **Radius**: 8px base (`--radius: 0.5rem`)
- Design tokens in both `artifacts/web-app/src/index.css` and `artifacts/admin-console/src/index.css`

## Routing

`App.tsx` uses `detectZone(path)` to split into 5 zones:

### web-app zones

| Zone | Paths | Layout |
|---|---|---|
| `public` | `/`, `/pricing` | `PublicLayout` (nav + footer) |
| `full-screen-auth` | `/auth`, `/register` | None (full screen, CEEDA branding) |
| `tenant-auth` | `/:tenant/login`, `/:tenant/logout`, `/:tenant/forgot-password`, `/:tenant/reset-password`, `/:tenant/verify-email`, `/:tenant/re-auth` | `TenantAuthShell` (split: form + carousel) |
| `tenant-slug-app` | `/:tenant/account/*`, `/:tenant/admin/*` | `TenantLayout` with `tenantSlug` prop |
| `legacy-tenant-app` | `/dashboard`, `/clients`, `/bookings`, etc. | `TenantLayout` (no slug prefix) |

### admin-console
- Login: `/auth` — email + password form, first-time login redirects to set-password page
- Auth context: `src/hooks/useAdminAuth.tsx` — `AdminAuthProvider` wrapping the app, stores session in localStorage
- Protected admin routes (in `AdminLayout`): `/dashboard`, `/tenants`, `/billing`, `/flags`, `/impersonate`, `/tickets`, `/health`
- Auth guard: `App.tsx` `ProtectedRouter` checks `useAdminAuth().user`, redirects to `/auth` if not logged in
- Logout: via user dropdown in `AdminLayout` top bar
- **Subscriptions section** (sidebar dropdown): Plans (`/subscriptions/plans`), Coupons (`/subscriptions/coupons`), Invoices (`/subscriptions/invoices`), Failed Payments (`/subscriptions/failed`), Plan Override (`/subscriptions/override`), Add-Ons (`/subscriptions/addons`), Revenue Analytics (`/subscriptions/revenue`), Churn & Renewals (`/subscriptions/churn`)
- **Settings section** (sidebar dropdown): General (`/settings/general`), Admin Users (`/settings/users`)
- **Admin user management**: API endpoints `GET/POST /admin/users`, `PATCH/DELETE /admin/users/:id`. Platform roles: `platform_admin`, `platform_support`, `platform_finance`, `platform_readonly`. All platform roles can log into admin console.
- **Login accepts all platform roles** (not just `platform_admin`): any user with `tenant_id = null` and a `platform_*` role can log in

## Auth Service Abstraction

`artifacts/web-app/src/lib/auth.ts`:
- `IAuthService` interface with all auth methods (signIn, Google, passkey, magicLink, phoneOTP, SSO, signOut, sessions, password reset, email verify, reAuth)
- `StubAuthService` — mock implementation (swap for real backend)
- `authService` singleton export

`artifacts/web-app/src/lib/tenant.ts`:
- `TenantInfo` type — slug, name, logo, allowedAuthMethods, ssoEnabled
- `resolveTenant(slug)` — async fetch (stub returns mock for known slugs, generates from slug for unknown)
- `tenantInitials()`, `slugFromPath()`, `tenantBase()` helpers

`artifacts/web-app/src/guards/RouteGuard.tsx`:
- `AuthGuard`, `GuestGuard`, `RoleGuard`, `TenantGuard` — all stubs, replace with real `useAuth()` hook

## Modules Built & Live

| Module | Status | Notes |
|---|---|---|
| Quick Repair | Live | Simplified 4-status flow (New→Work Done→Invoiced→Paid), no quotation/inspection. Uses `jobs` table with `type="quick_repair"`, ref prefix "QR-". Kanban + list views, detail page with parts CRUD. |
| Bookings | Live | Full CRUD, 7-status flow, advisor meta, stat strip, booking detail page |
| Quotations | Live | Full CRUD, line items CRUD with auto-recalc, advance payments (value/percentage, Stripe checkout), send/approve/reject/convert-to-job flow |
| Jobs | Live | Kanban + list views (7-lane incl. Delivered), job detail: live Start/Stop timer, assign-technician dialog, parts CRUD, photo URL upload, status history, QC section, Mark as delivered flow |
| Clients/Vehicles | Live | Customer table, detail page, vehicle detail page |
| Dashboard | Live | KPI strip, 7 live data sections |
| Invoices | Live | Full CRUD, line items, payments, stats strip, detail page, advance payment deduction from quotation (UI/PDF/email/SMS/WhatsApp) |
| Plan Catalog | Live | Centralized `plan_catalog` DB table (prices in USD). Admin editable via `/admin/plans`. Public API `GET /api/plans`. Consumed by: PricingPage, LandingPage pricing section, tenant BillingPage, admin PlansPage. |

### Invoice API Endpoints (`/api/invoices?tenant=<slug>`)
- `GET /stats` — dashboard KPIs (draft/sent/partial/paid/overdue/void counts + totals)
- `GET /` — paginated list with status/search filter
- `POST /` — create blank invoice
- `POST /from-job/:jobId` — create invoice pre-populated from job's parts list; includes technician notes + report notes (divider `--- Job Report ---`) in `notes` field
- `GET /:id` — full detail (invoice + line items + payments + jobReport[]), uses Drizzle `alias()` for cashier joins
- `PATCH /:id` — update fields (triggers recalc)
- `DELETE /:id` — delete (draft/void only)
- `GET /:id/lines` — list line items
- `POST /:id/lines` — add line item (auto-recalcs subtotal/tax/total)
- `PATCH /:id/lines/:lineId` — update line item (auto-recalcs)
- `DELETE /:id/lines/:lineId` — remove line item (auto-recalcs)
- `POST /:id/payments` — record payment (auto-updates paid_amount, sets partial/paid status)
- `POST /:id/send` — draft → sent; email includes job report section if report notes exist
- `POST /:id/void` — void invoice
- `GET /:id/pdf` — server-rendered printable HTML page (use browser Print → Save as PDF)
- `POST /:id/sync` — sync draft/sent invoice line items from linked quotation/job

**Key patterns**: `vehiclesTable.plate` (not `plate_number`), `alias(usersTable, "inv_cashier")` for multi-user joins

### Quotation API Endpoints (`/api/quotations?tenant=<slug>`)
- `GET /` — paginated list with status filter
- `POST /` — create draft
- `GET /:id` — full detail (lines, advance payments, balance)
- `PATCH /:id` — update draft fields
- `DELETE /:id` — delete draft only
- `GET /:id/lines` — list line items
- `POST /:id/lines` — add line item (auto-recalcs totals)
- `PUT /:id/lines/:lineId` — update line item (auto-recalcs)
- `DELETE /:id/lines/:lineId` — delete line item (auto-recalcs)
- `POST /:id/advance` — record advance payment
- `DELETE /:id/advance/:paymentId` — remove advance payment
- `POST /:id/set-advance` — set advance payment (type: none/value/percentage, value)
- `POST /:id/send` — draft → sent; email includes advance payment info if set
- `POST /:id/approve` — sent/viewed → approved
- `POST /:id/reject` — sent/viewed → rejected
- `POST /:id/convert` — approved only → creates job card, sets `converted_job_id`
- `GET /:id/pdf` — server-rendered printable HTML page (use browser Print → Save as PDF)

### Booking API Endpoints (`/api/bookings?tenant=<slug>`)
- `GET /` — paginated list with date/status filter
- `POST /` — create booking
- `GET /meta/advisors` — list advisors
- `GET /:id` — full detail
- `PATCH /:id` — update
- `DELETE /:id` — delete pending only
- `POST /:id/status` — status transition with guard

## DB Schema (26 tables across 6 domain files) — MIGRATED + SEEDED

| File | Tables |
|---|---|
| `platform.ts` | tenants, users, permissions, role_permissions, user_invites, sessions, devices, audit_logs, feature_flags, api_keys |
| `clients.ts` | clients, vehicles |
| `bookings.ts` | bookings |
| `jobs.ts` | quotations, quote_line_items, jobs, job_status_history, job_assignments, job_time_logs |
| `invoices.ts` | invoices, invoice_line_items, payments, deposits |
| `catalog.ts` | catalog_items, notification_logs, whatsapp_threads |

- Migration file: `lib/db/migrations/0000_right_red_wolf.sql`
- All monetary values: `numeric(12,2)` — never float
- Sequential human-readable refs (e.g. `BK-2024-0001`) via `seq` + `ref` columns
- Development seed: fictional workshop, owner, technician, platform admin, customer, vehicle, service, booking, job, and draft invoice. Only reserved `.invalid` email addresses; no real phone numbers or payment identities.

### Database environment isolation

- Production remains on the existing external Supabase database, selected by `SUPABASE_DATABASE_URL` when Replit supplies `REPLIT_DEPLOYMENT=1`. Do not replace that secret or migrate this project to the managed Replit database.
- Preview and local tools require `SUPABASE_DEVELOPMENT_DATABASE_URL` for a **separate Supabase project**. `NODE_ENV=production` alone still selects development, protecting preview builds and one-off scripts.
- There is no fallback to the live connection or managed `DATABASE_URL`; missing configuration or matching Supabase projects fails before opening a pool.
- Development now contains an explicitly authorized, non-anonymized workshop snapshot. Treat it as private customer data, not disposable fixtures. Do not export it, reset it, or refresh it from production without explicit approval. This is a one-time copy, not live synchronization.
- Both connection strings belong in Replit Secrets. Never commit them, log them, or copy production customer data into development.
- An empty development database can be bootstrapped with `initialize-development`. The legacy SQL history is incomplete for fresh installs, so this development-only command creates the current repository schema transactionally and baselines the existing migration journal. It refuses nonempty databases and production deployments.
- Normal `migrate` and Drizzle commands use the same selection as the API. Development seed commands refuse production deployments. Production schema changes still require separate authorization; Publish does not migrate external Supabase.
- Preview fixture sign-in: `owner@preview.invalid` at `/demo-workshop/login` or `technician@preview.invalid`; fixture password `PreviewOnly!2026`. These are public fictional credentials confined to the demo workshop. The public `admin@preview.invalid` platform account is disabled to protect the authorized real-data snapshot.
- The snapshot's owner uses a separate password supplied through `DEVELOPMENT_WORKSHOP_PASSWORD`; never print that secret or copy production password hashes. Email, Bird messaging and Stripe API calls are blocked outside an actual deployment, even when `NODE_ENV=production`. Copied integrations, notification toggles and live payment links remain disabled.
- New development tenant notifications are off; no live customer records, sessions, OAuth IDs, billing IDs, integration settings, or outbound message queues are copied.

### DB Scripts
```bash
pnpm --filter @workspace/db run generate   # Regenerate migration files
pnpm --filter @workspace/db run migrate    # Apply pending migrations
pnpm --filter @workspace/db run initialize-development # ONLY an empty development DB
pnpm --filter @workspace/db run seed       # Synthetic fixtures, development only
pnpm --filter @workspace/db run verify-isolation # Credential-free selection + rollback write probe (dev only)
pnpm --filter @workspace/db run test       # Selection guards and connection limits
pnpm --filter @workspace/db run push       # Push schema directly (dev only)
pnpm --filter @workspace/db run studio     # Open Drizzle Studio
```

## RBAC

11 roles — stored in `roles` enum + `permissions` / `role_permissions` tables (seeded):

**Platform**: `platform_admin`, `platform_support`, `platform_readonly`, `platform_finance`
**Tenant admin**: `owner`, `admin`
**Tenant staff**: `service_advisor`, `technician`, `cashier`, `parts_manager`, `receptionist`

66 permissions across 17 resources (bookings, clients, vehicles, quotations, jobs, invoices, payments, catalog, team, settings, audit_logs, api_keys, sso, platform_tenants, platform_billing, platform_flags, platform_users)

## Tenant App Shell

**Layout**: `artifacts/web-app/src/layouts/TenantLayout.tsx`
- Left: collapsible sidebar (220px ↔ 56px on desktop; overlay drawer on mobile via hamburger)
- Sidebar groups: **Main** (Dashboard, Customers, Bookings, Service Jobs, Quick Repair, Quotations, Invoices) → **Workspace** (Team, Settings) → **Admin** (Users, SSO, Audit log, API keys)
- Top bar: hamburger (mobile), Search/Cmd+K trigger (center), shop avatar + name (right), notification bell, user dropdown
- CEEDA logo (wrench icon + text) anchors the sidebar top
- Collapse toggle at sidebar bottom (desktop only)

**Command palette**: `src/components/CommandPalette.tsx` — triggered by ⌘K / Ctrl+K, searchable nav items using shadcn Command dialog

**Pages + loading states** (`src/hooks/usePageLoad.ts`): all section pages show a skeleton for ~350ms on mount then resolve to their empty state. Pattern is ready for real API data fetching.

| Route | Component |
|---|---|
| `/dashboard` | DashboardPage — live KPI strip, bookings/jobs/quotations/invoices tables, technician workload, revenue summary, activity feed |
| `/customers`     | ClientsPage — live table: search, All/Individual/Company filter, vehicle count, last visit, kebab menu (view/edit/delete), pagination |
| `/customers/:id` | CustomerDetailPage — stats strip, contact card, Vehicles/Bookings/Quotes/Jobs/Invoices tabs, edit/delete actions |
| `/vehicles/:id`  | VehicleDetailPage — plate/make/year header, details card (VIN/mileage/fuel/transmission), owner card, history tabs |
| `/jobs/:id`      | JobDetailPage — full job card: stats strip, customer/vehicle/team cards, mileage, timeline, 5-tab panel (Work/Parts/Time/Photos/History), status transition modal, technician notes, parts CRUD, time logs table, photo gallery, Mark as Paid two-step dialog (note → payment method → record payment via invoices API) |
| `/bookings` | BookingsPage — table with filter toolbar |
| `/quotations` | QuotationsPage — table with filter toolbar |
| `/jobs`          | JobsPage — live Kanban (6-lane) + List toggle, real-time lane counts, job cards with priority badges/elapsed time/tech initials, debounced search, New job drawer |
| `/invoices`     | InvoicesPage — live list with stats strip (Draft/Overdue/Outstanding/Total paid), status filter tabs, search |
| `/invoices/:id` | InvoiceDetailPage — customer/vehicle card, line items CRUD table, totals panel with discount+VAT, payment history, RecordPaymentDialog, SendPaymentLinkDialog (Stripe placeholder), void/delete actions |
| `/team` | TeamPage — member table with role badges, stats strip |
| `/settings` | SettingsPage — grouped hub (Workshop / Sales & Finance / Communication / Account / Developer) |
| `/settings/business` | BusinessPage — logo upload, identity, contact, social links; PATCH /settings/business |
| `/settings/hours` | HoursPage — per-day toggle + open/close time selectors; PATCH /settings/hours |
| `/settings/services` | ServicesPage — catalog CRUD table with type filter chips, Add/Edit/Delete dialog, active toggle |
| `/settings/team` | SettingsTeamPage — wrapped in SettingsLayout |
| `/settings/sales` | SalesPage — VAT rate, quote validity, payment terms, auto-invoice, invoice notes |
| `/settings/reporting` | ReportingPage — fiscal year start, coming-soon dashboard widgets, exports |
| `/settings/billing` | BillingPage — current plan status, 3-plan comparison cards, payment method, invoice history |
| `/settings/comms` | CommsPage — email sender, SMS sender ID, notification trigger toggles |
| `/settings/integrations` | IntegrationsPage — Stripe / WhatsApp / Twilio cards with enable+config dialogs |

**Routing**: `/clients` kept as backward-compat alias for `/customers`.

### Shared Hooks
- `useSettings()` / `useDistanceUnit()` — `artifacts/web-app/src/hooks/useSettings.ts` — fetches `/api/settings` and extracts `settings.distance_unit` (km/mi). Used across all pages that display mileage. 5-min stale time.

### Job Status Enum
`new → waiting → on_hold → qc → in_progress → completed → invoiced → paid → delivered` (+ `waiting_parts`, `cancelled`). The `paid` status is set automatically when an invoice payment is recorded via `POST /api/invoices/:id/payments` (triggers `recalcPaid`). The "Mark as Paid" button on JobDetailPage opens a two-step dialog: note → payment method → records payment against the linked invoice.

## Onboarding API

`POST /api/onboarding` — Creates a new tenant with full setup in a single request.

**Payload**:
```json
{
  "owner": { "name": "...", "email": "...", "password": "..." },
  "shop": { "name": "...", "categories": ["auto_mechanical", "ev_hybrid_specialists"], "phone": "...", "address": "...", "country": "AE", "team_size": "2_5" },
  "locale": { "currency": "AED", "timezone": "Asia/Dubai", "locale": "en" },
  "services": [{ "name": "...", "type": "labour", "unit_price": "150.00", "duration_min": 45 }]
}
```

**Returns**: `{ success: true, slug: "shop-name", tenantId: "uuid", userId: "uuid", redirectTo: "/dashboard" }`

**Operations**: validates categories and optional team-size range → selects an active paid catalog plan for the trial (preferring unlimited, never a hard-coded key) → hashes password → transactionally creates tenant, category relationships, owner, signup metadata and catalog items → sends verification after commit. Legacy single `shop.type` and optional `plan` remain accepted for older clients.

**Signup and trial access**: Seven steps: Account, Shop type, Business, Team size, Locale, Services, Launch. Team-size choices are `independent`, `2_5`, `6_10`, `11_20`, `20_plus`; the range is saved in signup audit metadata, not converted into exact headcounts. Launch keeps logo editing and Terms but shows no subscription choices or prices. New workshops receive seven days; existing trial deadlines are untouched. After expiry, reads stay available while writes require paid activation (Billing/Support remain usable). `GET /billing/access` exposes only access status to every authenticated workshop role. The tenant-only popup reuses the public pricing component; owners choose a plan through Billing, staff ask their owner.

### Workshop category context

- The existing signup category step supports nine predefined specialties with multiple selection, icons and no photos.
- `tenant_shop_categories` stores one relationship per tenant/category with a composite primary key. Existing tenant fields are not rewritten; installations with known legacy single-category columns are backfilled without deleting those fields.
- `GET /api/workshop/categories?tenant=<slug>` is authenticated and scoped to verified workshop membership, available to all tenant roles.
- `WorkshopCategoryProvider` supplies shared metadata to every tenant workspace page (catalogues, bookings, check-in, Job Cards, quotations, invoices and inventory). Business settings displays the saved selections; AI work summaries receive categories as background, never as evidence of work performed.
- Apply only the additive category migration to development with `pnpm --filter @workspace/db exec tsx ../../scripts/migrate-workshop-categories.ts`. The helper refuses production. External Supabase production requires separately authorized application of `lib/db/migrations/0019_workshop_categories.sql` **before publishing**; Publish does not perform this migration.
- Focused verification: `workshopCategories.integration.ts` covers real signup, login persistence and tenant isolation; `workshopCategoriesMigration.integration.ts` tests legacy migration in a rolled-back scratch schema. Both refuse production and use synthetic fixtures only.
- Shared specialty starters live in `@workspace/api-zod/starter-catalog`: 15 labour services and 15 parts/materials total. Ranked round-robin selection represents every selected specialty, skips shared type/name duplicates, and stops at 15 of each. Prices are editable illustrative estimates with fixed currency factors, not surveyed averages or live exchange rates. CEEDA's theme/design stays unchanged.
- Signup previews both services and parts, keeps edits/toggles/deletions when revisiting steps, and converts draft amounts when the selected currency changes. Onboarding seeds starters only when `services` is omitted; explicit owner edits (including `[]`) are authoritative. No existing tenant catalogue is backfilled or overwritten. Check-in uses specialty service names as optional suggestions, never automatic billable lines.
- Starter verification: API Vitest `src/services/starterCatalog.test.ts` and `src/routes/onboarding.test.ts`; development-only `pnpm --filter @workspace/api-server exec tsx src/lib/starterCatalog.integration.ts`; browser `node --test artifacts/web-app/tests/starter-catalog.browser.test.mjs`.

## Dashboard API

`GET /api/dashboard?tenant=<slug>` — Returns all dashboard data in a single request (7 parallel DB queries).

**Response shape**:
```json
{
  "currency": "AED",
  "kpis": { "bookings_today": 0, "active_jobs": 0, "revenue_month": "451.50", "unpaid_invoices_count": 0, "unpaid_invoices_total": "0.00" },
  "revenue": { "today": "451.50", "week": "451.50", "month": "451.50" },
  "bookings_today": [],
  "active_jobs": [],
  "pending_quotations": [],
  "unpaid_invoices": [],
  "technician_workload": [{ "id": "uuid", "name": "...", "active_count": "0", "completed_today": "1" }],
  "recent_activity": [{ "id": "uuid", "from_status": null, "to_status": "waiting", "created_at": "...", "job_ref": "Insp-2026-0001", "changed_by_name": "..." }]
}
```

**Auth**: Uses `?tenant=<slug>` for now; will use session when auth is wired.
**Caching**: `staleTime: 60_000`, `refetchInterval: 120_000` on the client.
**Route file**: `artifacts/api-server/src/routes/dashboard.ts` (mounted at `/dashboard` inside `/api` router)

## Key Files

| File | Purpose |
|---|---|
| `artifacts/web-app/src/App.tsx` | 5-zone routing via `detectZone()` |
| `artifacts/web-app/src/lib/auth.ts` | `IAuthService` interface + `StubAuthService` mock |
| `artifacts/web-app/src/lib/tenant.ts` | Tenant resolution + helpers |
| `artifacts/web-app/src/guards/RouteGuard.tsx` | Auth/role guard stubs |
| `artifacts/web-app/src/layouts/PublicLayout.tsx` | Marketing site nav + footer |
| `artifacts/web-app/src/layouts/TenantLayout.tsx` | App sidebar (Account + Admin sections) + topbar |
| `artifacts/web-app/src/pages/auth/TenantAuthShell.tsx` | Split-screen layout for tenant auth pages |
| `artifacts/web-app/src/pages/auth/TenantLoginPage.tsx` | Multi-method login (password/magic/phone/Google/SSO/passkey) |
| `artifacts/web-app/src/pages/tenant/admin/UsersPage.tsx` | Team member management with invite dialog |
| `artifacts/web-app/src/pages/tenant/admin/SsoPage.tsx` | SAML 2.0 SSO configuration |
| `artifacts/web-app/src/pages/tenant/admin/AuditPage.tsx` | Filterable audit event log |
| `artifacts/web-app/src/pages/tenant/admin/ApiKeysPage.tsx` | API key create/revoke with scope picker |
| `artifacts/web-app/src/pages/tenant/account/DevicesPage.tsx` | Trusted devices with revoke |
| `artifacts/admin-console/src/App.tsx` | Admin routing (login/protected split) |
| `artifacts/admin-console/src/layouts/AdminLayout.tsx` | Dark sidebar + topbar |
| `lib/db/src/schema/index.ts` | Schema barrel export |
| `lib/api-spec/openapi.yaml` | API contract (source of truth) |

## Support Tickets

- Tenant entry point: "Get Help" button in `TenantLayout.tsx` opens `SupportDialog.tsx` (subject/category/priority/description). Posts to `POST /api/support/tickets` with `tenant_slug` + `user_id`; server derives `contact_name`/`contact_email` from the verified tenant user (body contact fields are ignored to prevent spoofing) and creates the ticket inside a `db.transaction`.
- Ref format: `TK-{seq+1000}` where `seq` is a serial column.
- Admin surface (`SupportTicketsPage.tsx`): list with filter/search, detail dialog with thread + reply + status/priority controls. Bell icon in `AdminLayout.tsx` polls `/admin/support/notifications` every 30s. Dashboard shows unread alert card.
- Schema: `support_tickets` (status/priority/category enums, ack/resolve timestamps, atomic `reply_count`) + `support_ticket_messages` (cascade on ticket delete). Migration `0002_add_support_tickets.sql`.
- Auth: admin endpoints require `X-Admin-Id` (`requirePlatformAdmin`); reply increments `reply_count` via SQL, auto-bumps status `open → in_progress`; auto-ack uses `WHERE acknowledged_at IS NULL` for idempotency.
- Tenant ticket inbox at `/settings/support` (`pages/tenant/settings/SupportPage.tsx`): list of the workshop's tickets with status filter + search, click row → chat-style thread dialog with reply box. Tenant reply auto-bumps `waiting_on_customer`/`resolved` → `in_progress`. Polls list every 30s, thread every 15s. Closed tickets are read-only.
- Tenant endpoints (no admin header): `GET /support/tickets`, `GET /support/tickets/:id` (also marks `tenant_last_read_at` up to last returned message — race-safe), `POST /support/tickets/:id/messages`. All scoped via `resolveTenantUser` (verifies user belongs to tenant) with IDOR returning 404.
- Schema column `tenant_last_read_at` (migration `0003_add_tenant_last_read.sql`) drives the per-row "New reply" badge: a ticket is unread when any platform message has `created_at > tenant_last_read_at`.

## Signed delivery thank-you and feedback

- Job Card and Express delivery queues one `delivery_thank_you` email inside the same transaction as the signed handover. Delivery still requires a paid, synchronized invoice and a valid signature.
- Reuses the existing production-only customer email worker, persistent message IDs, provider idempotency and retries. No automatic emails are queued or sent in Preview; no historical deliveries are backfilled.
- Email includes the workshop's saved social links from Business Settings and a 30-day, purpose-bound link to `/api/delivery-feedback`. Unsafe/non-HTTP social URLs are omitted. Communication Settings has an email-only thank-you switch.
- Public GET only displays a form. POST saves a single 1–5 overall experience rating and optional comments as a separate `delivery_feedback` note, never modifying the signed handover. Tenant, job and handover identity come exclusively from the signed token.
- The Job Card/Express handover panel displays post-delivery feedback separately, refreshed by the existing detail polling. Existing message/note storage is reused; no database migration is needed.
- Focused tests: `RUN_DELIVERY_INTEGRATION=1 pnpm --filter @workspace/api-server exec vitest run src/routes/deliveryFeedback.integration.test.ts --testTimeout=45000 --hookTimeout=45000` uses isolated synthetic development tenants and mocked external sends/storage. `node --test artifacts/web-app/tests/delivery-feedback.browser.test.mjs` checks the signed-in UI with fictional responses.

## Object Storage

- App Storage (GCS-backed) is provisioned. Env: `DEFAULT_OBJECT_STORAGE_BUCKET_ID`, `PUBLIC_OBJECT_SEARCH_PATHS`, `PRIVATE_OBJECT_DIR`.
- Server: `artifacts/api-server/src/lib/objectStorage.ts` + `objectAcl.ts` and `routes/storage.ts`.
- Endpoints (mounted under `/api`):
  - `POST /storage/uploads/request-url` → returns `{ uploadURL, objectPath }`
  - `PUT <uploadURL>` → upload bytes directly to GCS
  - `GET /storage/objects/<path>` → serve uploaded object
- The separate Expo technician mobile app has been removed. Keep the technician web portal and shared technician API; do not recreate the mobile app unless requested.
- Used by: inspection notes (`job_notes.media` jsonb column — `Array<{url, kind:'image'|'video'}>`).
- NOTE: storage routes are currently unauthenticated, matching the rest of the API surface (which trusts the `tenant` query param). Tighten when global auth is introduced.

## TypeScript & Monorepo

- Every package extends `tsconfig.base.json` (`composite: true`)
- Typecheck from root: `pnpm run typecheck`
- DB push (dev): `pnpm --filter @workspace/db run push`
- API codegen: `pnpm --filter @workspace/api-spec run codegen`

## Node.js Version

24

## Package Manager

pnpm

## Public pages: shared header/footer

All public pages (SPA marketing pages and the server-rendered blog) share one header/footer:
`artifacts/web-app/src/layouts/public-chrome/PublicChrome.tsx`. SPA pages use `PublicLayout`;
the blog gets the same components server-rendered via `publicChrome.ts` (built by
`pnpm run chrome:build`). New public pages must use this shared chrome, never a copy.
See `artifacts/web-app/PUBLIC_PAGES.md`.
