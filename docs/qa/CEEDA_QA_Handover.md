# CEEDA — QA Handover Documentation

**Version:** August 2026  
**Prepared for:** External QA Engineer  
**Application:** CEEDA Workshop Management Platform  
**Production URL:** https://www.ceeda.me

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [User Roles](#2-user-roles)
3. [User Journeys](#3-user-journeys)
4. [Feature Inventory](#4-feature-inventory)
5. [Screenshots](#5-screenshots)
6. [Forms Reference](#6-forms-reference)
7. [Test Scenarios](#7-test-scenarios)
8. [Known Limitations](#8-known-limitations)
9. [Browser Support](#9-browser-support)
10. [Error Handling](#10-error-handling)
11. [QA Checklist](#11-qa-checklist)

---

## 1. Project Overview

### What is CEEDA?

CEEDA is a **multi-tenant SaaS platform** for automotive workshops. Each workshop signs up and gets its own isolated workspace — their own team, customers, jobs, bookings, and invoices — completely separate from other workshops on the platform.

### Business Purpose

To give automotive shops (mechanical, body fixing, tires, electrical/battery, auto care) a single system to manage their entire operation: from customer walk-in to invoice delivery.

### Target Users

| Audience | Description |
|---|---|
| **Workshop owners** | Set up and manage the whole workshop, billing, and team |
| **Workshop staff** | Service advisors, technicians, cashiers, receptionists, parts managers |
| **Platform administrators** | CEEDA internal staff who manage all tenants across the platform |

### High-Level Workflow

```
New workshop signs up → 14-day free trial starts → Owner adds team members
→ Customers walk in / book online → Booking created → Vehicle checked in
→ Inspection performed → Quotation created → Customer approves
→ Work begins → QC check → Invoice generated → Payment collected → Delivered
```

---

## 2. User Roles

The platform has two role groups: **tenant roles** (workshop staff) and **platform roles** (CEEDA internal staff).

---

### 2.1 Tenant Roles (Workshop App)

#### Owner
- **Purpose:** Full control of the workshop account
- **Can do:** Everything — all modules, billing, subscription management, team management, settings, reports, data export
- **Restrictions:** None within their own tenant
- **Note:** The owner account is created during signup and cannot be invited

#### Admin
- **Purpose:** Day-to-day management without billing access
- **Can do:** Dashboard, customers, bookings, quotations, jobs, invoices, inspections, team management, all settings
- **Restrictions:** Cannot access billing or subscription management

#### Service Advisor
- **Purpose:** Manage customer relationships and service flow
- **Can do:** Dashboard, customers, bookings, quotations, jobs, invoices, account settings
- **Restrictions:** Cannot manage team members or billing

#### Technician
- **Purpose:** Perform and track assigned repair work
- **Can do:** Jobs list (assigned jobs only), account settings
- **Restrictions:** Cannot see customer financial data, pricing, bookings, or settings. Redirected to /jobs on login.

#### Cashier
- **Purpose:** Handle payments and invoices
- **Can do:** Dashboard, customers, bookings, quotations, jobs, invoices
- **Restrictions:** Cannot manage team, settings, or billing

#### Parts Manager
- **Purpose:** Manage parts inventory and service catalog
- **Can do:** Dashboard, customers, bookings, quotations, jobs, invoices, service catalog
- **Restrictions:** Cannot manage team, settings, or billing

#### Receptionist
- **Purpose:** Front desk — bookings and customer intake
- **Can do:** Dashboard, customers, bookings, quotations, jobs
- **Restrictions:** Cannot access invoices, team management, billing, or settings

---

### 2.2 Platform Roles (Admin Console — Internal Only)

The admin console at `/admin-console/` is restricted to CEEDA internal staff. It is **not accessible** to workshop owners or their staff.

| Role | Access |
|---|---|
| **Platform Admin** | Full access: all tenants, billing, subscriptions, feature flags, settings, user management |
| **Platform Support** | Dashboard, tenant list, impersonation, support tickets, system health |
| **Platform Finance** | Dashboard, billing, subscriptions, traffic analytics, system health |
| **Platform Readonly** | Dashboard, tenants (view only), billing, traffic, tickets, health |

---

## 3. User Journeys

---

### 3.1 Workshop Signup (Onboarding)

**Purpose:** A new workshop owner creates their account and configures their workspace.

**Path:** `https://www.ceeda.me/register`

| Step | Screen | Description |
|---|---|---|
| 1 | Create your account | Enter full name, email, password (min 8 chars). Or use "Continue with Google" — if the Google account has no existing CEEDA account, the form is pre-filled and onboarding continues. |
| 2 | Shop type | Select workshop type: Auto Mechanical, Body Fixing, Tires, Electrical & Battery, Auto Care |
| 3 | Your business | Enter shop name, phone, address, country, number of workers and technicians |
| 4 | Locale & currency | Select currency, timezone, and display language |
| 5 | Services | A pre-filled list of common services for the chosen shop type. Toggle on/off, edit prices and duration |
| 6 | Branding & plan | Upload a logo (optional), select a subscription plan. Click "Launch Workshop" to complete setup. |

**Expected result:** Workshop is created, owner is signed in, and redirected to `/dashboard`. A verification email is sent.

**Cancel:** At any step, clicking **Cancel** (top right) asks for confirmation and returns to the homepage.

---

### 3.2 Sign In

**Purpose:** Existing workshop staff sign in to their workspace.

**Path:** `https://www.ceeda.me/auth` or `https://www.ceeda.me/{tenant-slug}/login`

**Methods available:**
1. **Email + password** — enter email and password, click Sign in
2. **Magic link** — click "Email me a sign-in link instead", enter email, receive a one-time link by email
3. **Google OAuth** — "Continue with Google" — matches by Google account or email address; links the Google account automatically on first use
4. **Phone OTP** — [Internal Implementation Hidden]

**Expected result after successful login:**
- Technicians → `/jobs`
- All other roles → `/dashboard`

**Forgot password:**
1. Click "Forgot?" on the login form
2. Enter email address
3. Receive a password reset email
4. Click the link in the email → set a new password

---

### 3.3 Dashboard

**Purpose:** Overview of workshop performance at a glance.

**Path:** `/dashboard`

**What is shown:**
- Today's date and workshop name
- KPI cards (loading skeleton until data arrives): jobs today, revenue, open bookings, and similar metrics
- Monthly Revenue chart: Actual vs Projected
- Jobs by Category breakdown
- Top Technicians performance

**Actions available:** "+ New booking" button (top right), global search bar, notifications bell

---

### 3.4 Bookings

**Purpose:** Schedule and manage customer appointments.

**Path:** `/bookings`

![Bookings Calendar](screenshots/08-bookings.jpg)

**Views:** List, Calendar (Day / Week / Month)

**Flow — Create a booking:**
1. Click "+ New booking"
2. Select or search for an existing customer, or create a new one
3. Select vehicle (existing or new)
4. Choose date, time, and bay/resource
5. Select services
6. Confirm — booking is saved, SMS/email confirmation is sent to customer

**Flow — Check in a customer:**
1. Find booking on the calendar or list
2. Click booking → open detail
3. Click "Check in" → creates a Service Job from the booking

**Other booking actions:** Reschedule (drag on calendar or edit), reassign bay, cancel, view history

**Filters:** All statuses / Pending / Confirmed / Checked in / Cancelled / No-show

---

### 3.5 Service Jobs (Full Service)

**Purpose:** Track vehicles through the full repair workflow.

**Path:** `/jobs`

![Jobs Kanban](screenshots/06-jobs.jpg)

**Views:** Kanban board, List

**Kanban columns (left to right):**

| Column | Meaning |
|---|---|
| New | Job created, not yet started |
| Checked-in | Vehicle is in the workshop |
| Inspection | Vehicle being inspected |
| Work Done / QC | Repairs complete, quality check |
| Invoiced / Awaiting Payment | Invoice sent to customer |
| Delivered / Paid | Payment received, vehicle returned |

**Full job lifecycle:**
1. **New** → vehicle details, assign technician
2. **Checked-in** → vehicle received, mileage recorded
3. **Inspection** → technician logs findings, photos, condition items
4. **Quotation** → service advisor builds quote from inspection findings
5. **Customer approval** → customer approves or declines line items
6. **In Progress** → work begins, time tracking active
7. **QC** → quality check before handover
8. **Invoice** → auto-generated from approved quote; sent to customer
9. **Delivery** → payment confirmed, vehicle returned

**On-Hold:** A job can be placed on hold at any stage (waiting for parts, customer decision, etc.)

---

### 3.6 Quick Repair

**Purpose:** Express flow for simple jobs — skips full inspection.

**Path:** `/quick-repairs`

![Quick Repair](screenshots/11-quick-repairs.jpg)

**Kanban columns:** New → Work Done → Invoiced → Paid

**Flow:**
1. Create quick repair → select customer + vehicle
2. Add parts and labour directly (no inspection step)
3. Generate quote → customer approves
4. Invoice is created automatically
5. Collect payment → mark as Paid

---

### 3.7 Customers (CRM)

**Purpose:** Manage customer profiles, vehicles, and service history.

**Path:** `/customers`

![Customers List](screenshots/07-customers.jpg)

**List features:**
- Search by name, phone, or email
- Filter by type: All / Individual / Company
- Columns: Customer name, Phone, Email, Vehicles, Last visit

**Customer profile includes:**
- Contact details (name, phone, email, preferred contact channel)
- Customer type (Individual / Company)
- Tags
- Linked vehicles with make/model/year/plate/VIN
- Full service history (all jobs and invoices)

**Create a customer:** "+ New customer" → fill name (required), phone, email, type → Save

**Create a vehicle from customer profile:** Open customer → Vehicles tab → "+ Add vehicle"

---

### 3.8 Quotations

**Purpose:** Review and manage all quotes in one place.

**Path:** `/quotations`

**List columns:** Ref #, Customer, Vehicle, Status, Created, Est. hours, Total

**Status filter:** All / Draft / Pending approval / Approved / Declined / Expired

**Quotation lifecycle:**
- Created from a service job inspection or manually
- Sent to customer for approval (SMS/email link)
- Customer approves or declines individual line items
- Approved quote triggers job progression to "In Progress"

---

### 3.9 Invoices

**Purpose:** Manage billing and payment collection.

**Path:** `/invoices`

![Invoices](screenshots/09-invoices.jpg)

**Status filters:** All / Draft / Sent / Partial / Overdue / Paid / Void

**Invoice features:**
- Auto-created when a job completes with an approved quote
- Manual "cash invoice" option
- VAT support (line-level and whole-invoice)
- Line discounts and whole-invoice discounts
- Deposits
- PDF generation with workshop branding
- Delivery by SMS or email
- Partial payment recording
- Void protection on paid invoices

**Invoice statuses:** Draft → Sent → Partially Paid → Paid (terminal) / Void

---

### 3.10 Inspections

**Purpose:** Digital vehicle inspection reports.

**Path:** `/inspections`

**Features:**
- Structured condition checklists (configurable templates)
- Photo capture per finding
- Condition ratings per item (e.g. OK / Monitor / Action Required)
- Findings can be converted to quote line items with one click
- Shared with customer as a branded report

---

### 3.11 Team Management

**Purpose:** Invite and manage workshop staff.

**Path:** `/team`

![Team](screenshots/13-team.jpg)

**Summary cards:** Total members, Active, Suspended, Pending invites

**Invite flow:**
1. Click "Invite member"
2. Enter email address
3. Select role (Admin, Service Advisor, Technician, Cashier, Parts Manager, Receptionist — Owner cannot be invited)
4. Send invite → invitee receives email with a link to set their password

**Member actions:** View profile, change role, suspend/reactivate, revoke invite

---

### 3.12 Settings

**Purpose:** Configure every aspect of the workshop.

**Path:** `/settings`

![Settings Hub](screenshots/12-settings.jpg)

| Section | Purpose |
|---|---|
| **Business setup** | Workshop name, logo, address, contact info, VAT number, public booking page info |
| **Services** | Service and parts catalog with pricing, SKUs, labour time, VAT, categories. Inspection templates. |
| **Scheduling** | Opening hours, days off, exception dates, bay/resource management, online booking settings |
| **Sales** | Payment methods, tax configuration, service charges, receipts, gift cards |
| **Billing** | Subscription plan, payment method, billing history, add-ons |
| **Users** | Team management (alias for /team) |
| **Communications** | Email/SMS branding, notification templates, message preferences |
| **Reporting** | Fiscal year, dashboard widget preferences, data export |
| **Support tickets** | Raise and track support requests with CEEDA |

---

### 3.13 Billing & Subscription (Tenant)

**Purpose:** Manage the workshop's subscription.

**Path:** `/settings/billing`

![Billing](screenshots/14-billing.jpg)

**Displays:** Current plan name, trial/active status badge, available upgrade plans with features and pricing

**Actions:**
- View current plan and trial end date
- Upgrade/downgrade plan (Enterprise plan shows "Contact sales" instead of self-serve upgrade)
- Add payment method (card)
- View billing history
- Add-ons and messaging balance (SMS credits)

---

### 3.14 Account & Security

**Purpose:** Personal account management.

**Paths:** `/account/security`, `/account/sessions`, `/account/devices`

**Security page:** Change password, link/unlink Google account, enable two-factor authentication

**Sessions page:** View all active login sessions with IP, device, last active. Revoke individual sessions or all other sessions.

**Devices page:** View trusted devices, remove devices

---

### 3.15 Sign Out

**Method:** Click "Sign out" in the bottom-left sidebar  
**Expected result:** Session is ended server-side, user is redirected to `/auth`

---

### 3.16 Email Verification

**When triggered:** Immediately after account creation  
**Flow:** User receives a verification email → clicks link → email is marked as verified → banner/prompt disappears from the app

---

### 3.17 Password Reset

**Flow:**
1. Click "Forgot?" on the sign-in page
2. Enter email → submit
3. Receive reset email (check spam if not received within 2 minutes)
4. Click link in email → set new password (min 8 characters)
5. Sign in with new password

---

## 4. Feature Inventory

---

### 4.1 Marketing Website

| Feature | Expected Behaviour | Edge Cases | Validation |
|---|---|---|---|
| Homepage | Loads at `/`, shows hero, features, social proof, CTAs | Should load for unauthenticated visitors | None |
| "Get started" / "Create your shop" CTAs | Navigate to `/register` | — | — |
| "Sign in" button | Navigates to `/auth` | — | — |
| Pricing page | Shows plan cards with monthly/annual toggle, 20% annual saving badge | Switching toggle updates prices | None |
| Features page | Describes product capabilities | — | — |
| Solutions page | Describes use cases by shop type | — | — |
| Legal page | Terms of Service, Privacy Policy | — | — |
| About page | Company information | — | — |

---

### 4.2 Authentication

| Feature | Expected Behaviour | Edge Cases | Validation |
|---|---|---|---|
| Email + password login | Correct credentials → dashboard | Wrong password: "Invalid email or password". Unverified email: warning shown but login still proceeds | Email required, password required |
| Magic link login | Click "Email me a sign-in link" → enter email → receive link → click → signed in | Link expires after ~15 minutes | Valid email format required |
| Google OAuth login | Redirect to Google → consent → return to app | New Google account with no CEEDA account: starts onboarding wizard pre-filled. Existing email: links the Google account automatically | — |
| Google OAuth signup | "Continue with Google" on register page → prefills name and email in step 1 | — | — |
| Password reset | Request email → click link → set new password | Link expires; request can be repeated | Password min 8 characters |
| Email verification | Link in welcome email verifies the account | Can be re-sent if expired | — |
| Re-authentication | Sensitive actions prompt for password re-entry | — | Password required |

---

### 4.3 Onboarding Wizard

| Feature | Expected Behaviour | Edge Cases | Validation |
|---|---|---|---|
| 6-step progress bar | Top bar shows progress; completed steps are filled | Back button available from step 2 onwards | — |
| Email uniqueness check | Step 1 validates email is not already registered before proceeding | Duplicate email shows inline error with a "Sign in" link | Name, email, and password (min 8 chars) all required |
| Shop type selection | Step 2 shows 5 shop type cards | Must select one to proceed | Required |
| Pre-filled services | Step 5 pre-populates services based on shop type choice | User can toggle any service on/off, edit price and duration | — |
| Plan selection | Step 6 shows available plans from the catalog; recommended plan is pre-selected | Enterprise plan may show "Contact sales" | — |
| Launch Workshop | Creates tenant, seeds catalog, sends verification email, signs in owner | Duplicate slug: system auto-appends a number | All required fields across all steps |
| Cancel | Confirmation dialog → returns to homepage | Progress is lost | — |

---

### 4.4 Bookings

| Feature | Expected Behaviour | Edge Cases | Validation |
|---|---|---|---|
| Calendar view | Day/Week/Month calendar showing bookings as blocks | Empty calendar shows blank grid | — |
| List view | Table of bookings with status filter | Empty state message | — |
| Create booking | Modal/form → customer + vehicle + service + time → save | New customer can be created inline | Date/time and customer required |
| Edit booking | Change time, bay, or notes | Cannot edit a checked-in booking | — |
| Reschedule | Drag on calendar or edit form | — | New slot required |
| Status filter | Filter bookings by status | "All statuses" shows everything | — |
| Check-in from booking | Creates a service job | Booking must be in Confirmed status | — |
| SMS/email confirmation | Sent automatically on booking creation | Requires customer phone/email | — |
| 24-hour reminder | Automatic reminder to customer | Requires customer phone/email | — |

---

### 4.5 Service Jobs

| Feature | Expected Behaviour | Edge Cases | Validation |
|---|---|---|---|
| Kanban board | Drag cards between columns to advance status | Cards cannot skip required steps | — |
| List view | Sortable/filterable table alternative | — | — |
| Assign technician | Assign one or more technicians to a job | Technicians only see their assigned jobs | — |
| Time tracking | Start/stop timer per technician per job | Multiple technicians can track simultaneously | — |
| On Hold | Move job to on-hold state with a reason | Can be resumed | Reason text optional |
| Job notes | Add internal notes per job | Visible to all staff | — |
| Vehicle mileage | Record odometer at check-in and delivery | — | Numeric |
| Status progression | New → Checked-in → Inspection → QC → Invoiced → Delivered | Cannot skip inspection if template is required | — |

---

### 4.6 Inspections

| Feature | Expected Behaviour | Edge Cases | Validation |
|---|---|---|---|
| Inspection templates | Configurable in Settings → Services | Default templates seeded by shop type | — |
| Condition ratings | Each item: OK / Monitor / Action Required | — | — |
| Photo capture | Attach photos to findings | Multiple photos per finding | — |
| Convert to quote | "Action Required" items can be added to quote as lines | — | — |
| Customer report | Branded PDF/link shareable with customer | — | — |

---

### 4.7 Quotations

| Feature | Expected Behaviour | Edge Cases | Validation |
|---|---|---|---|
| Build quote | Add labour and parts lines from catalog or freehand | Prices and durations pulled from catalog | Line item name and price required |
| Send to customer | Customer receives SMS/email with approval link | — | At least one approved line required to proceed |
| Customer approves/declines | Individual line-level approval | Declined lines are removed from job scope | — |
| Expiry | Quotation expires after a set period | Expired quote must be re-sent | — |
| Status flow | Draft → Pending → Approved / Declined / Expired | — | — |

---

### 4.8 Invoices

| Feature | Expected Behaviour | Edge Cases | Validation |
|---|---|---|---|
| Auto-creation | Invoice created from approved quote on job completion | — | — |
| Manual invoice | Cash/walk-in invoice created directly | — | Customer required |
| VAT | Configurable per line or per whole invoice | Uses tenant VAT rate from settings | — |
| Discounts | Per-line and whole-invoice percentage or fixed | Cannot exceed invoice total | Numeric, non-negative |
| Deposit | Record deposit paid upfront | Deposit deducted from balance | Numeric, non-negative |
| PDF generation | Branded PDF with workshop logo and details | — | — |
| SMS/email delivery | Send invoice to customer | Requires customer phone/email | — |
| Partial payment | Record multiple payments | Balance calculated automatically | Amount must be ≤ remaining balance |
| Paid protection | Paid invoices cannot be edited or voided | Admin override [Internal Implementation Hidden] | — |
| Status flow | Draft → Sent → Partially Paid → Paid / Void | — | — |

---

### 4.9 Customers (CRM)

| Feature | Expected Behaviour | Edge Cases | Validation |
|---|---|---|---|
| Customer list | Searchable table, filter by Individual/Company | Empty state when no customers | — |
| Create customer | Name, phone, email, type, tags | Duplicate phone/email: allowed (no unique constraint shown in UI) | Name required |
| Customer profile | Full contact info, vehicles, service history, notes | — | — |
| Add vehicle | VIN, make, model, year, plate, colour, fuel type | Multiple vehicles per customer | Plate or VIN recommended |
| Service history | Timeline of all jobs and invoices for that customer/vehicle | — | — |
| Tags | Free-form labels on customer profiles | — | — |

---

### 4.10 Team Management

| Feature | Expected Behaviour | Edge Cases | Validation |
|---|---|---|---|
| Invite member | Send email invite with role | Cannot invite an Owner | Valid email required; role required |
| Accept invite | Invitee receives email, clicks link, sets password | Invite expires | Password min 8 characters |
| Change role | Owner/Admin can change a member's role | Cannot demote the last Owner | — |
| Suspend/reactivate | Suspending prevents login | Suspended user sessions are invalidated | — |
| Revoke invite | Cancel a pending invite before acceptance | — | — |

---

### 4.11 Settings — Business Setup

| Feature | Expected Behaviour | Edge Cases | Validation |
|---|---|---|---|
| Workshop name | Displayed throughout the app and on documents | — | Required |
| Logo upload | Appears on invoices, PDFs, booking confirmations | Accepted: PNG, JPG; recommended square | File size limit applies |
| Address | Shown on invoices | — | — |
| VAT number | Shown on invoices | — | — |
| Public booking link | Shareable URL for customers to self-book | Can be enabled/disabled | — |

---

### 4.12 Settings — Service Catalog

| Feature | Expected Behaviour | Edge Cases | Validation |
|---|---|---|---|
| Add service/part | Name, type (labour/part/consumable/package), default price, duration, SKU, VAT, category | — | Name and price required |
| Edit/delete catalog item | Changes apply to new jobs | Existing job lines are not retroactively updated | — |
| Inspection templates | Create/edit checklist templates per shop type | — | Template name required |
| Categories | Organise items into categories | — | — |

---

### 4.13 Global Search

**Trigger:** Click search bar (top centre) or press `Cmd/Ctrl + K`

**Searches across:** Customers, vehicles, jobs, bookings, invoices

**Expected behaviour:** Results appear as you type; click a result to navigate directly to that record

---

### 4.14 Notifications

**Bell icon** (top right) — shows unread notification count

**Types:** Job status changes, booking confirmations, invoice payments, team invites

---

## 5. Screenshots

### 5.1 Marketing Homepage
![Homepage](screenshots/01-homepage.jpg)

---

### 5.2 Sign-In Page
![Login](screenshots/02-login.jpg)

---

### 5.3 Onboarding — Step 1: Create Your Account
![Register Step 1](screenshots/03-register-step1.jpg)

---

### 5.4 Pricing Page
![Pricing](screenshots/04-pricing.jpg)

---

### 5.5 Workshop Dashboard
![Dashboard](screenshots/05-dashboard.jpg)

---

### 5.6 Service Jobs (Kanban)
![Jobs](screenshots/06-jobs.jpg)

---

### 5.7 Customers List
![Customers](screenshots/07-customers.jpg)

---

### 5.8 Bookings Calendar
![Bookings](screenshots/08-bookings.jpg)

---

### 5.9 Invoices List
![Invoices](screenshots/09-invoices.jpg)

---

### 5.10 Quotations List
![Quotations](screenshots/10-quotations.jpg)

---

### 5.11 Quick Repair Board
![Quick Repair](screenshots/11-quick-repairs.jpg)

---

### 5.12 Settings Hub
![Settings](screenshots/12-settings.jpg)

---

### 5.13 Team Management
![Team](screenshots/13-team.jpg)

---

### 5.14 Billing & Plan
![Billing](screenshots/14-billing.jpg)

---

### 5.15 Platform Admin Console Login
![Admin Console Login](screenshots/15-admin-login.jpg)

---

## 6. Forms Reference

### F1 — Signup / Register (Step 1)

| Field | Required | Type | Validation |
|---|---|---|---|
| Full name | Yes | Text | Non-empty |
| Email address | Yes | Email | Valid email format; must not already have an account |
| Password | Yes | Password | Minimum 8 characters |

**Success:** Moves to Step 2  
**Errors:** "An account with this email already exists" (inline, with Sign in link); password length toast error

---

### F2 — Sign In

| Field | Required | Type | Validation |
|---|---|---|---|
| Email address | Yes | Email | Valid email format |
| Password | Yes | Password | Any non-empty string (server validates) |

**Success:** Redirected to dashboard (or /jobs for technicians)  
**Errors:** "Invalid email or password" (does not reveal which is wrong)

---

### F3 — Forgot Password

| Field | Required | Type | Validation |
|---|---|---|---|
| Email address | Yes | Email | Valid email format |

**Success:** "Check your email" confirmation shown  
**Errors:** No error shown for non-existent email (security measure — same message shown)

---

### F4 — Set New Password (Reset)

| Field | Required | Type | Validation |
|---|---|---|---|
| New password | Yes | Password | Minimum 8 characters |
| Confirm password | Yes | Password | Must match new password |

**Success:** Password changed; user redirected to sign in  
**Errors:** "Passwords do not match", length error

---

### F5 — New Customer

| Field | Required | Type | Validation |
|---|---|---|---|
| Name | Yes | Text | Non-empty |
| Type | Yes | Select | Individual / Company |
| Phone | No | Tel | — |
| Email | No | Email | Valid email format if provided |
| Tags | No | Multi-select | — |

**Success:** Customer created; profile opens  
**Errors:** Name required error

---

### F6 — New Vehicle

| Field | Required | Type | Validation |
|---|---|---|---|
| Make | No | Text/Select | — |
| Model | No | Text | — |
| Year | No | Number | 4-digit year |
| Plate number | No | Text | — |
| VIN | No | Text | 17 characters recommended |
| Colour | No | Text | — |
| Fuel type | No | Select | — |

**Success:** Vehicle added to customer profile  
**Note:** At least plate or VIN is strongly recommended for identification

---

### F7 — New Booking

| Field | Required | Type | Validation |
|---|---|---|---|
| Customer | Yes | Search/select or create | — |
| Vehicle | Yes | Select from customer's vehicles or add new | — |
| Date | Yes | Date | Must be in the future |
| Time | Yes | Time | Within workshop opening hours |
| Services | No | Multi-select from catalog | — |
| Notes | No | Text | — |

**Success:** Booking saved; confirmation sent to customer  
**Errors:** Date/time conflict if bay is already booked

---

### F8 — Invite Team Member

| Field | Required | Type | Validation |
|---|---|---|---|
| Email | Yes | Email | Valid email; not already a member |
| Role | Yes | Select | Admin, Service Advisor, Technician, Cashier, Parts Manager, Receptionist |

**Success:** Invite sent; appears in "Pending invites"  
**Errors:** "Email already in use" if already a member; invalid email format

---

### F9 — Service Catalog Item

| Field | Required | Type | Validation |
|---|---|---|---|
| Name | Yes | Text | Non-empty |
| Type | Yes | Select | Labour / Part / Consumable / Package |
| Default price | Yes | Number | Positive number |
| Duration (minutes) | No | Number | Positive integer |
| SKU | No | Text | — |
| Description | No | Text | — |
| VAT rate | No | Number | 0–100 |
| Category | No | Select/create | — |

---

### F10 — Invoice Payment Recording

| Field | Required | Type | Validation |
|---|---|---|---|
| Amount | Yes | Number | Must be > 0 and ≤ remaining balance |
| Payment method | Yes | Select | Cash / Card / Bank transfer / Other |
| Date | Yes | Date | — |
| Notes | No | Text | — |

---

## 7. Test Scenarios

---

### 7.1 Positive Tests

| ID | Scenario | Steps | Expected Result |
|---|---|---|---|
| P01 | Successful signup with email | Complete all 6 onboarding steps with valid data | Workshop created, signed in, on dashboard, verification email received |
| P02 | Successful signup with Google | Click "Continue with Google", complete OAuth, fill remaining onboarding steps | Same as P01, name and email pre-filled |
| P03 | Sign in with email/password | Enter valid credentials | Redirected to dashboard (or /jobs for technician) |
| P04 | Sign in with magic link | Request link, click from email | Signed in without password |
| P05 | Forgot password flow | Request reset, click email link, set new password, sign in | New password works |
| P06 | Create a customer | Fill required name field, submit | Customer appears in list |
| P07 | Create a booking | Select customer + vehicle + slot, submit | Booking appears in calendar |
| P08 | Full job lifecycle | Check in → inspect → quote → approve → work → QC → invoice → pay | Job reaches Delivered/Paid status; invoice shows Paid |
| P09 | Quick repair | Create, add parts/labour, invoice, pay | Moves to Paid column |
| P10 | Invoice partial payment | Record 50% payment | Status becomes "Partially Paid", balance updated |
| P11 | Invite team member | Send invite to new email | Invite email received; pending invite shown |
| P12 | Accept team invite | Click link in invite email, set password | Can sign in with new account; correct role applied |
| P13 | Technician role restriction | Sign in as technician | Only /jobs accessible; no sidebar navigation to other modules |
| P14 | Cancel onboarding | During any step, click Cancel, confirm | Returned to homepage, no account created |
| P15 | Plan upgrade | Go to Settings → Billing, click Upgrade, select a plan | Plan updated, confirmation shown |

---

### 7.2 Negative Tests

| ID | Scenario | Steps | Expected Result |
|---|---|---|---|
| N01 | Signup with existing email | Register with email already in use | Inline error "An account with this email already exists" with Sign in link |
| N02 | Signup with short password | Enter password less than 8 characters | Error: "Password must be at least 8 characters" |
| N03 | Sign in with wrong password | Enter valid email, wrong password | "Invalid email or password" |
| N04 | Sign in with unknown email | Enter email not registered | "Invalid email or password" (same message, no account enumeration) |
| N05 | Google login — no account, tenant context | Log in via Google at /{tenant}/login with no existing account | Error: "No account found for this Google address" |
| N06 | Access dashboard when signed out | Navigate to /dashboard without being signed in | Redirected to /auth |
| N07 | Technician accesses /customers | Sign in as technician, navigate to /customers | Redirected to /jobs |
| N08 | Receptionist accesses /invoices | Sign in as receptionist, navigate to /invoices | Redirected or access denied |
| N09 | Void a paid invoice | Attempt to void a fully paid invoice | Not permitted; Void option disabled or error shown |
| N10 | Record payment exceeding balance | Enter payment amount > outstanding balance | Validation error; payment rejected |
| N11 | Invite with already-registered email | Invite an email already on the team | Error: "Email already in use" |
| N12 | Reset password with expired link | Use old reset link | Error: "This link has expired. Please request a new one." |
| N13 | Magic link — wrong email | Request magic link for email not registered | Same confirmation shown (no account enumeration) |
| N14 | Skip required onboarding field | Try to proceed without required field | Inline validation error; cannot advance |

---

### 7.3 Boundary Tests

| ID | Scenario | Expected Result |
|---|---|---|
| B01 | Password exactly 8 characters | Accepted |
| B02 | Password 7 characters | Rejected |
| B03 | Invoice line item with price = 0 | Allowed (free item) |
| B04 | Negative price on invoice line | Validation error |
| B05 | Booking on today's date, past time | Validation error |
| B06 | Booking on a day workshop is closed | Error or warning shown |
| B07 | Customer name — single character | Accepted |
| B08 | Customer name — empty string | Rejected |
| B09 | Very long workshop name (100+ chars) | Truncated in UI where necessary; stored correctly |
| B10 | Two simultaneous bookings in the same bay | Conflict warning shown |

---

### 7.4 Permission Tests

| ID | Scenario | Expected Result |
|---|---|---|
| PR01 | Technician navigates to /customers | Redirected to /jobs |
| PR02 | Receptionist navigates to /invoices | Access denied / redirected |
| PR03 | Non-owner navigates to /settings/billing | Only Owner/Admin can see billing |
| PR04 | Service advisor tries to manage team | No team management access |
| PR05 | Platform admin console accessed by workshop staff | Requires platform_* role credentials; workshop staff credentials rejected |
| PR06 | Unauthenticated user accesses any /dashboard route | Redirected to /auth |

---

### 7.5 Validation Tests

| ID | Scenario | Expected Result |
|---|---|---|
| V01 | Email field accepts "not-an-email" | Inline validation: "Enter a valid email address" |
| V02 | Phone field accepts letters | Input restricted or validation error shown |
| V03 | Year field accepts "abcd" | Input rejected or validation error |
| V04 | Invoice amount field accepts text | Input rejected |
| V05 | Onboarding step 1 — all fields empty, click Continue | All required fields flagged |

---

### 7.6 Usability Tests

| ID | Scenario | Expected Result |
|---|---|---|
| U01 | Search bar (Cmd/Ctrl+K) | Opens search overlay; results appear as typed |
| U02 | Sidebar navigation | All permitted links are accessible; active page is highlighted |
| U03 | Mobile responsive — login page | Form is readable and usable at 375px width |
| U04 | Mobile responsive — dashboard | KPI cards stack vertically; no horizontal overflow |
| U05 | Empty states | Lists with no data show a helpful empty-state message, not a blank page |
| U06 | Loading states | Skeleton loaders shown while data fetches; no content flash |
| U07 | Notification bell | Unread count displayed; clicking opens notification panel |
| U08 | Cancel onboarding | Confirmation dialog prevents accidental loss of progress |

---

### 7.7 Session Tests

| ID | Scenario | Expected Result |
|---|---|---|
| S01 | Sign out | Session ended server-side; user redirected to /auth |
| S02 | Open app in two tabs, sign out in one | Second tab redirects to /auth on next navigation |
| S03 | Revoke session from /account/sessions | That session is immediately invalidated |
| S04 | Session persists across browser restart | User remains signed in (30-day session) |
| S05 | Suspended user tries to sign in | "Your account has been deactivated" error |

---

### 7.8 Regression Tests

After any deployment, re-test the following critical paths:

| ID | Critical Path |
|---|---|
| R01 | New workshop signup end-to-end (email + Google) |
| R02 | Existing user login (email + Google) |
| R03 | Forgot password → reset → sign in |
| R04 | Create booking → check in → create job |
| R05 | Job full lifecycle → invoice → payment |
| R06 | Quick repair → invoice → paid |
| R07 | Invite team member → accept invite → sign in |
| R08 | Settings → business setup → save |
| R09 | Platform admin console login |
| R10 | Cancel onboarding → return to homepage |

---

## 8. Known Limitations

| Area | Limitation | Details |
|---|---|---|
| **Plan billing** | Payment processing not yet connected | Subscription management is UI-complete; actual card charging is not live. "Add card" and billing management UI are present but payment gateway integration is pending. |
| **Book a Demo** | No destination page | The "Book a demo" CTA on the marketing site does not yet lead to a booking form or calendar. |
| **Platform Admin — System Health** | Metrics and APM integrations not yet configured | The System Health page in the admin console shows "Metrics integration coming soon" and "APM integration coming soon" placeholders. |
| **Tenant URL scheme** | Most `/{tenant}/` slug routes redirect to 404 | Authenticated routes use legacy paths (e.g. `/dashboard`, `/jobs`) not `/my-workshop/dashboard`. Only account sub-routes work under the slug path. |
| **Google signup** | Requires setting a password | Signing up via Google still requires completing the onboarding wizard including a password field. The account is not fully passwordless. |
| **Email verification** | App remains functional without verifying | Users can use the app fully without verifying their email; a prompt is shown but it is not enforced as a blocker. |
| **Inspection photos** | Mobile camera required for best experience | Photo capture on the inspection page is best tested on a mobile device or with a connected camera. |
| **Reporting exports** | Data export configuration in settings | Full reporting/export features are partially implemented. The reporting settings page exists; specific export formats should be validated for completeness. |

---

## 9. Browser Support

### Supported Browsers

| Browser | Minimum Version | Notes |
|---|---|---|
| Google Chrome | Latest 2 major versions | Primary supported browser |
| Mozilla Firefox | Latest 2 major versions | Fully supported |
| Microsoft Edge | Latest 2 major versions | Chromium-based; fully supported |
| Apple Safari | Latest 2 major versions | Test on both macOS and iOS |
| Mobile Chrome (Android) | Latest | Responsive layout |
| Mobile Safari (iOS) | Latest | Responsive layout |

### Responsive Breakpoints

| Size | Width | Expected Behaviour |
|---|---|---|
| Mobile | < 768px | Single-column layout; sidebar collapses to hamburger menu |
| Tablet | 768px – 1024px | Sidebar collapsed by default; 2-column grid where applicable |
| Desktop | > 1024px | Full sidebar visible; multi-column dashboard layout |

### Not Supported
- Internet Explorer (any version)
- Chrome/Firefox versions older than 2 years

---

## 10. Error Handling

### User-visible Error Types

| Scenario | What the user sees |
|---|---|
| Network request fails | Toast notification: "Something went wrong. Please try again." |
| Form validation error | Inline red text below the relevant field |
| Authentication error | Toast or inline: specific message (e.g. "Invalid email or password") |
| Permission denied (route) | Silently redirected to the user's allowed home page |
| Resource not found (404) | "Page not found" error page with a link back to the dashboard |
| Server error (500) | Toast: "An unexpected error occurred. Please try again." |
| Session expired | Redirected to `/auth` with a message to sign in again |
| Duplicate email on signup | Inline error with a link to sign in |
| Plan not found on signup | "Unknown plan" error; user remains on step 6 to re-select |
| Invoice — overpayment | Validation prevents payment amount exceeding balance |
| Booking conflict | Error or warning when trying to book an already-occupied slot |
| Google OAuth cancelled | Returned to login page with a message that sign-in was cancelled |

### Empty States

Every list page has an empty state message explaining why the list is empty and what to do:
- Invoices: "No invoices yet. Invoices are created from service job or quick repair flows."
- Jobs: "No service jobs"
- Quick Repairs: "No repairs"
- Team: "No team members yet"
- Quotations: "No quotations found. Quotations are created from service job or quick repair flows."

---

## 11. QA Checklist

### Marketing & Public Pages
- [ ] Homepage loads correctly with all sections visible
- [ ] "Get started" and "Create your shop" CTAs navigate to `/register`
- [ ] "Sign in" navigates to `/auth`
- [ ] Pricing page loads with monthly/annual toggle working
- [ ] Features, Solutions, Legal, About pages all load without errors

### Authentication
- [ ] Email + password login — valid credentials succeed
- [ ] Email + password login — invalid credentials show correct error
- [ ] Google OAuth login — existing account signs in
- [ ] Google OAuth login — new account starts onboarding pre-filled
- [ ] Magic link sign-in — link received and works
- [ ] Forgot password — reset email received, link works, new password accepted
- [ ] Email verification link works
- [ ] Sign out ends session and redirects to /auth

### Onboarding
- [ ] All 6 steps are reachable via the Continue button
- [ ] Back button returns to previous step correctly
- [ ] Cancel button shows confirmation dialog, then returns to homepage
- [ ] Duplicate email shows inline error with Sign in link
- [ ] Password < 8 chars shows error
- [ ] Completing all steps creates a workshop and signs in the owner
- [ ] Verification email is sent
- [ ] Google-prefilled name and email appear in step 1 fields

### Dashboard
- [ ] KPI cards render (may show skeleton while loading)
- [ ] Monthly Revenue chart renders
- [ ] "+ New booking" button is visible and functional
- [ ] Search bar opens with Cmd/Ctrl+K

### Bookings
- [ ] Calendar view shows week grid
- [ ] Day/Week/Month toggles work
- [ ] List view shows bookings in table format
- [ ] "+ New booking" opens booking form
- [ ] Status filter works
- [ ] Booking is created successfully with required fields

### Service Jobs
- [ ] Kanban board renders all columns
- [ ] List view toggle works
- [ ] Search filters jobs
- [ ] Job card is visible in the correct column
- [ ] Job detail page opens from clicking a card

### Quick Repair
- [ ] Board renders 4 columns (New, Work Done, Invoiced, Paid)
- [ ] List view available
- [ ] Quick repair card can be created

### Customers
- [ ] Customer list loads
- [ ] Search by name/phone/email filters correctly
- [ ] Individual / Company filter works
- [ ] "+ New customer" form opens and saves
- [ ] Customer profile opens with tabs (details, vehicles, history)

### Invoices
- [ ] Invoice list loads with status KPI cards
- [ ] Status filter tabs work (All, Draft, Sent, Partial, Overdue, Paid, Void)
- [ ] Search filters by invoice # and customer name
- [ ] Invoice detail page loads

### Quotations
- [ ] Quotation list loads
- [ ] Status filter works
- [ ] Quotation detail page loads

### Team
- [ ] Team page shows member count cards
- [ ] Search members works
- [ ] Invite flow opens a form with email + role fields
- [ ] Pending invites section visible

### Settings
- [ ] Settings hub shows all 9 section cards
- [ ] Business Setup opens and saves
- [ ] Services catalog opens and items are listed
- [ ] Scheduling/hours page opens
- [ ] Billing page shows current plan and available plans
- [ ] Communications page opens
- [ ] Reporting page opens

### Role-Based Access
- [ ] Technician cannot access /customers, /bookings, /invoices, /settings
- [ ] Receptionist cannot access /invoices
- [ ] Non-owner cannot access /settings/billing
- [ ] Unauthenticated user cannot access any /dashboard route

### Error Handling
- [ ] 404 page shown for unknown routes
- [ ] Empty state shown on all list pages with no data
- [ ] Toast notifications appear for success and error actions
- [ ] Form validation errors appear inline, not as popups

### Responsive / Mobile
- [ ] Login page usable at 375px (iPhone SE)
- [ ] Register/onboarding wizard usable on mobile
- [ ] Dashboard readable on mobile (cards stack vertically)
- [ ] Bookings calendar readable on tablet

### Platform Admin Console (internal)
- [ ] Login page loads at `/admin-console/`
- [ ] Workshop staff credentials are rejected
- [ ] Platform admin credentials grant access to dashboard
- [ ] Tenant list loads and is searchable
- [ ] Impersonation requires a reason (min 10 characters)

---

*End of QA Handover Document*

*For questions about functionality, contact the development team. Do not share this document publicly as it describes system behaviour in detail.*
