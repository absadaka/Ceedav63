# Workshop API authorization review

The route families below cover the routes mounted in the API app and main
router, including nested job/report routes. Public does not mean trusted: each
listed exception retains its own token, session, webhook or public-data contract.
This is an application authorization review, not a claim of a complete security
audit of OAuth, third-party providers, or the platform.

| Routes | Authentication / permissions |
| --- | --- |
| `/healthz`, `/plans`, `/pricing-content`, public blog, workshop public metadata | Intentionally public, no workshop credentials or customer/job data |
| Demo requests and website-visitor ingestion | Public intake, own validation/rate protection; not tenant business APIs |
| `/auth/login`, password reset, invitation acceptance, verification | Public entry points, credential/token validation, expiry and rate limits; invitation/reset tokens are consumed atomically |
| `/auth/me`, `/auth/account`, `/auth/logout` | Own session only; inactive/deleted users rejected for reads; setup-required users have no normal account/workshop access |
| Google auth start/callback | Existing external identity entry point; setup-required/inactive users cannot create normal sessions; records successful login/activity |
| `/onboarding` | Existing public registration validation and rate limiter |
| `/admin/*`, admin blog | Separate platform-admin cookie/role guard; tenant admin is not platform admin |
| Stripe webhook, payment-success, advance-success | Existing provider signature/payment proof; no client-declared paid entitlement |
| Quote email-action | Existing signed quotation/action/version token |
| Invoice/quotation PDF | Existing document-specific expiring signed token for customer access. Authenticated calls also pass membership and technician default-deny |
| Public storage objects | Existing public object ACL; never a source of tenant permissions |
| Private storage objects | Existing per-object ACL; protected report/check-in assets use their own authorized job/report endpoints |
| Dashboard, clients, vehicles, bookings | Authenticated tenant membership; technician default-deny; existing cashier read-only operational guard |
| Quotations and invoices, payment/refund/send/history/PDF-token actions | Authenticated tenant membership and existing financial-action checks; technicians default-denied before reaching these routers |
| `/jobs`, kanban, detail, notes, parts, status | Managers retain workshop-wide access. Technicians are dispatched to a separate default-deny router exposing safe assigned-job projections and explicitly allowed actions only |
| Job check-in, comeback, assignment, invoice/conversion actions | Existing manager workflow; technician router denies alternate/nested entry points |
| Technician history | Personal completion evidence required, safe projections, read-only after reassignment or terminal stage |
| `/job-reports/*`, previews, uploads, assets, actions, sharing | Actor and tenant checks, assignment or personal completion history; report ownership; historical/terminal reports read-only for technicians except an assigned technician correcting their own explicitly rejected Work Done report; manager review/share rules preserved |
| `/team` and invitations | Owner/admin only, request identity supplies inviter; cross-workshop email ownership preserved; pending duplicate prevention serialized |
| Team role/status/removal | Owner/admin; self and owner protected; only owners can manage other admins or grant owner/admin; actor/target checked under transaction locks, sessions revoked |
| Invitation revocation | Owner/admin, tenant-scoped; owner/admin invitations owner-only; revoked placeholder cannot sign in or accept |
| `/billing/*`, including usage | Owner-only for every route; admin and technician receive 403 |
| Workshop settings/catalog/integrations | Existing manager checks for mutations; technician has only a separate safe name/type/sku catalog projection |
| Support | Existing own-user/manager checks and tenant membership; technician default-deny |

## Regression evidence

`src/lib/workshopAccess.integration.test.ts` exercises the real tenant middleware,
real mounted route stack and an isolated development database. Outbound email is
stubbed. Tests include unauthorised billing, self/owner/other-admin changes,
cross-tenant requests, unassigned job and report access, alternate PDF/nested
routes, permitted admin/owner reads, safe technician projections and personal
read-only completion history. Session revocation is tested after warm lookups.
