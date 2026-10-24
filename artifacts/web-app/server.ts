/**
 * Express server wrapping the Vite dev/static server.
 *
 * In development (NODE_ENV !== "production"):
 *   - Vite runs in middleware mode; the Express server owns the port.
 *   - robots.txt and sitemap.xml are served before Vite handles anything.
 *   - All HTML responses have per-route <title> and <meta> injected so that
 *     crawlers that do not execute JS still receive meaningful metadata.
 *
 * In production:
 *   - Static files are served from dist/public.
 *   - The SPA catch-all reads dist/public/index.html and injects per-route
 *     metadata before sending, so SSR bots see a complete <head>.
 */

import express from "express";
import { createServer } from "node:http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDev = process.env.NODE_ENV !== "production";

const rawPort = process.env.PORT;
if (!rawPort) throw new Error("PORT environment variable is required.");
const PORT = Number(rawPort);
if (Number.isNaN(PORT) || PORT <= 0)
  throw new Error(`Invalid PORT value: "${rawPort}"`);

/* ─── Per-route metadata ──────────────────────────────────────────────────── */

interface RouteMeta {
  title: string;
  description: string;
  canonical: string;
  ogImage?: string;
  ogLocale?: string;
  noindex?: boolean;
}

const DEFAULT_OG_IMAGE = "https://www.ceeda.me/opengraph.jpg";
const DEFAULT_OG_LOCALE = "en_AE";

const ROUTE_META: Record<string, RouteMeta> = {
  "/": {
    title: "Ceeda - Auto Shops Software Management",
    description:
      "Streamline your auto workshop with ceeda — bookings, job cards, inspections, invoices, and team management in one platform. Built for garages in the UAE.",
    canonical: "https://www.ceeda.me/",
    ogImage: DEFAULT_OG_IMAGE,
  },
  "/pricing": {
    title: "Pricing — ceeda Garage Management Software",
    description:
      "Simple, transparent pricing for ceeda. From solo technicians to multi-bay workshops — find the plan that fits your garage.",
    canonical: "https://www.ceeda.me/pricing",
    ogImage: DEFAULT_OG_IMAGE,
  },
  "/demo": {
    title: "Request a Product Demo — ceeda Workshop Software",
    description:
      "See how ceeda helps independent workshops manage bookings, jobs, customers and invoices. Share your details and request a preferred demo time in Dubai.",
    canonical: "https://www.ceeda.me/demo",
    ogImage: DEFAULT_OG_IMAGE,
  },
  "/features": {
    title: "Features — ceeda Garage Management Software",
    description:
      "Digital job cards, vehicle inspections, booking calendar, invoicing, parts inventory, and the ceeda technician app — all in one workshop platform.",
    canonical: "https://www.ceeda.me/features",
    ogImage: DEFAULT_OG_IMAGE,
  },
  "/solutions": {
    title: "Solutions — ceeda for Every Workshop Type",
    description:
      "ceeda adapts to general repair shops, tyre centres, bodywork specialists, and fleet workshops. Discover how ceeda fits your business.",
    canonical: "https://www.ceeda.me/solutions",
    ogImage: DEFAULT_OG_IMAGE,
  },
  "/about": {
    title: "About — ceeda",
    description:
      "Learn about ceeda — the team building the future of garage management software in the UAE and beyond.",
    canonical: "https://www.ceeda.me/about",
    ogImage: DEFAULT_OG_IMAGE,
  },
  "/docs": {
    title: "Documentation — ceeda",
    description:
      "Getting started guides, tutorials, and help articles for ceeda garage management software.",
    canonical: "https://www.ceeda.me/docs",
    ogImage: DEFAULT_OG_IMAGE,
  },
  "/legal": {
    title: "Legal — ceeda",
    description:
      "Terms of service, privacy policy, and legal information for ceeda garage management software.",
    canonical: "https://www.ceeda.me/legal",
    ogImage: DEFAULT_OG_IMAGE,
  },
  "/register": {
    title: "Create Your Workshop Account — ceeda",
    description:
      "Create your ceeda workshop account. Set up your garage, add services, and choose a plan to manage bookings, jobs, and invoices in one place.",
    canonical: "https://www.ceeda.me/register",
    ogImage: DEFAULT_OG_IMAGE,
  },
  "/auth": {
    title: "Sign In to Your Workshop — ceeda",
    description:
      "Sign in to ceeda to manage your workshop's bookings, job cards, customers, and invoices. New to ceeda? Create your workshop account.",
    canonical: "https://www.ceeda.me/auth",
    ogImage: DEFAULT_OG_IMAGE,
    noindex: true,
  },
};

const FALLBACK_META: RouteMeta = {
  title: "Ceeda - Auto Shops Software Management",
  description:
    "ceeda is a garage management platform for auto repair shops.",
  canonical: "https://www.ceeda.me",
  ogImage: DEFAULT_OG_IMAGE,
};

/* ─── Static body content for crawlers ───────────────────────────────────── */
/**
 * Pre-rendered HTML body content for each public route.
 * Injected into <div id="root"> so crawlers that don't execute JavaScript
 * still see the page's primary content, headings, and links.
 * React replaces this content on the client once JS loads.
 */
const PAGE_BODY: Record<string, string> = {
  "/": `
    <main>
      <section>
        <h1>Run your Garage Smarter.</h1>
        <p>The Leading Software for Automotive Shops</p>
        <p>Streamline your auto workshop with ceeda — bookings, job cards, inspections, invoices, and team management in one platform. Built for garages in the UAE and GCC.</p>
        <a href="/register">Get started free</a>
        <a href="/pricing">See pricing</a>
      </section>
      <section>
        <h2>Every tool your workshop needs, in one place</h2>
        <p>From the dashboard to the final invoice — ceeda replaces spreadsheets, group chats, and paper job cards with one clean system.</p>
        <article>
          <h3>Your entire workshop at a glance</h3>
          <p>See today's bookings, active jobs, revenue and unpaid invoices in one live view. Know exactly what's happening on the floor without leaving your desk.</p>
          <ul>
            <li>Live booking and job counters</li>
            <li>Daily and monthly revenue tracking</li>
            <li>Technician workload overview</li>
          </ul>
        </article>
        <article>
          <h3>Bookings, inspections and estimates</h3>
          <p>A calendar built for workshops — not generic scheduling. Walk-ins, online bookings and advisor assignments all in one place. No double-booking, no missed appointments.</p>
          <ul>
            <li>Calendar and list views with status filters</li>
            <li>Walk-in check-in in under 30 seconds</li>
            <li>Online booking link you can share with customers</li>
          </ul>
        </article>
        <article>
          <h3>Manage your job cards</h3>
          <p>Every service job flows through a visual pipeline — from check-in to estimation, work in progress and invoicing. Your team always knows what's next.</p>
          <ul>
            <li>Drag-and-drop Kanban workflow</li>
            <li>Priority and urgency flags</li>
            <li>Full job history with time tracking</li>
          </ul>
        </article>
      </section>
      <section>
        <h2>Trusted by workshops across the UAE and GCC</h2>
        <ul>
          <li><strong>250+</strong> Workshops using ceeda</li>
          <li><strong>180k+</strong> Job cards processed</li>
          <li><strong>AED 2M+</strong> Invoices managed</li>
          <li><strong>4.9 / 5</strong> Average customer rating</li>
        </ul>
      </section>
      <section>
        <h2>The workshop journey</h2>
        <ol>
          <li><strong>Check in</strong> — Advisor creates a booking in seconds. Vehicle details auto-fill from the CRM.</li>
          <li><strong>Quote</strong> — Drag services from catalogue. Set price. Share via WhatsApp or email — customer approves with one tap.</li>
          <li><strong>Job card</strong> — Auto-created on approval. Technician sees it on their phone. Kanban board tracks status.</li>
          <li><strong>Invoice</strong> — Generated automatically when job is marked complete. Sent to the customer in a click.</li>
        </ol>
      </section>
      <section>
        <h2>What workshop owners say</h2>
        <blockquote>
          <p>We went from 4 hours of admin per day to under 30 minutes. ceeda paid for itself in the first week.</p>
          <cite>Mohammed Al-Harbi, Owner, Al-Harbi Auto Centre — Riyadh</cite>
        </blockquote>
        <blockquote>
          <p>The instant invoicing alone changed everything. Customers pay the same day now.</p>
          <cite>Priya Nair, Workshop Manager, FastFix — Dubai</cite>
        </blockquote>
        <blockquote>
          <p>My technicians can update job status from their phones. No more shouting across the workshop.</p>
          <cite>Ahmed Mansour, Owner, Mansour Motors — Abu Dhabi</cite>
        </blockquote>
      </section>
    </main>`,

  "/pricing": `
    <main>
      <section>
        <h1>Simple, honest pricing</h1>
        <p>No hidden fees. No per-seat surprises. 14-day free trial on every plan.</p>
        <a href="/register">Start free trial</a>
      </section>
      <section>
        <h2>Frequently asked questions</h2>
        <dl>
          <dt>Can I switch plans anytime?</dt>
          <dd>Yes. Upgrade or downgrade from billing settings. Changes take effect at the next billing cycle.</dd>
          <dt>Is there a setup fee?</dt>
          <dd>No. Get started in under 5 minutes. No setup fee, no contracts.</dd>
          <dt>What payment methods do you accept?</dt>
          <dd>All major cards via Stripe. Bank transfer available on Enterprise.</dd>
          <dt>Can I export my data?</dt>
          <dd>Anytime. Export clients, bookings, and invoices as CSV.</dd>
          <dt>Is my data secure?</dt>
          <dd>Encrypted in transit and at rest. ISO 27001-certified infrastructure.</dd>
          <dt>Do you support multiple locations?</dt>
          <dd>Yes, on Enterprise. Contact us for multi-location pricing.</dd>
          <dt>What's included in the free trial?</dt>
          <dd>Full access to your chosen plan for 14 days. No credit card needed.</dd>
          <dt>Can I use ceeda in Arabic?</dt>
          <dd>Arabic (RTL) support is on the roadmap. Contact us if you need it sooner.</dd>
        </dl>
      </section>
    </main>`,

  "/features": `
    <main>
      <section>
        <h1>The full workshop, in one place.</h1>
        <p>From the first phone call to the final invoice, ceeda is the operating system for modern auto workshops. Bookings, jobs, inspections, quotes and invoices — all built for the way your team actually works on the floor.</p>
        <a href="/register">Start free trial</a>
        <a href="/pricing">Compare plans</a>
      </section>
      <section>
        <article id="bookings">
          <h2>Bookings that fit how your shop actually runs.</h2>
          <p>Take walk-ins, phone bookings and online requests in one calendar. Assign bays, share confirmations via WhatsApp, and turn any booking into a job in one tap.</p>
          <ul>
            <li>Day, week and bay views with drag-to-reschedule</li>
            <li>WhatsApp &amp; email confirmations and reminders</li>
            <li>Convert a booking to a service job in one click</li>
            <li>Block off bays for breaks, training or downtime</li>
          </ul>
        </article>
        <article id="service-jobs">
          <h2>Every job, from check-in to delivery.</h2>
          <p>A single record per vehicle that walks through inspection, estimation, repair, QC, invoicing and delivery — with assigned techs, time tracking and customer history attached.</p>
          <ul>
            <li>Status flow: new → waiting → in-progress → QC → completed → delivered</li>
            <li>Built-in technician timer with start/stop on every task</li>
            <li>Photos, parts, notes and reports — all in one place</li>
            <li>Auto-update the customer when status changes</li>
          </ul>
        </article>
        <article id="quick-repair">
          <h2>Quick repairs without the paperwork.</h2>
          <p>For oil changes, tyre swaps and small jobs that don't need a full inspection. Add parts, share a quote by WhatsApp, get it approved and invoice — all in under a minute.</p>
          <ul>
            <li>Lightweight workflow: parts → quote → invoice</li>
            <li>Reusable service catalogue with pre-set prices</li>
            <li>Approve, reject or revise quotes from the customer's phone</li>
            <li>Auto-syncs with the main invoice system</li>
          </ul>
        </article>
        <article id="quotations">
          <h2>Quotations your customers actually understand.</h2>
          <p>Build itemised estimates with parts, labour, tax and discounts. Share via WhatsApp or email and watch in real time as the customer approves or rejects each line.</p>
          <ul>
            <li>Drag-and-drop line items with VAT/tax handled automatically</li>
            <li>Customer-facing approval page with line-level accept/reject</li>
            <li>Versions and revisions — never lose what was sent</li>
            <li>Convert an approved quote into a service job in one tap</li>
          </ul>
        </article>
        <article id="customers">
          <h2>A clean record of every customer and their cars.</h2>
          <p>Customer profiles linked to all their vehicles, with full service history, total lifetime spend, preferred contact channel and notes the team can see at check-in.</p>
          <ul>
            <li>Multi-vehicle profiles with VIN, plate, mileage and colour</li>
            <li>Full service timeline per vehicle</li>
            <li>Tags for fleet, VIP, dealer and warranty customers</li>
            <li>GDPR-friendly customer search and export</li>
          </ul>
        </article>
        <article id="invoices">
          <h2>Invoices that match the work you actually did.</h2>
          <p>Auto-generated from approved quotes and completed jobs, with VAT, discounts and deposits handled. Share branded PDFs over WhatsApp or email in a click.</p>
          <ul>
            <li>Auto-sync with the related job and quotation</li>
            <li>PDF and HTML versions on a tenant-branded template</li>
            <li>Deposits and balances tracked per invoice</li>
            <li>Status: draft → sent → partially paid → paid</li>
          </ul>
        </article>
        <article id="inspections">
          <h2>Multi-point inspections that build trust.</h2>
          <p>A guided checklist with photos and notes for every section of the vehicle. The customer gets a shareable report and a quote built from the findings — no awkward phone calls.</p>
          <ul>
            <li>Configurable templates per vehicle category</li>
            <li>Photo and video evidence for every finding</li>
            <li>Auto-build a quotation from inspection findings</li>
            <li>Customer-facing inspection report on a private link</li>
          </ul>
        </article>
      </section>
    </main>`,

  "/solutions": `
    <main>
      <section>
        <h1>Solutions for every type of automotive workshop</h1>
        <p>ceeda adapts to general repair shops, tyre centres, bodywork specialists, and fleet workshops. Discover how ceeda fits your business.</p>
        <a href="/register">Start free trial</a>
      </section>
      <section>
        <article id="car-maintenance">
          <h2>For independent garages and service centers.</h2>
          <p>Run scheduled servicing, diagnostics and mechanical repairs on one platform — from booking the customer in to handing the keys back.</p>
          <ul>
            <li>Multi-bay scheduling with technician assignment</li>
            <li>Digital vehicle inspections with photo evidence</li>
            <li>Parts catalogue, labour rates and quote builder</li>
            <li>Customer service history per vehicle</li>
          </ul>
        </article>
        <article id="bodyshops">
          <h2>Built for collision repair and paint jobs.</h2>
          <p>Track every panel, every coat and every approval. Document damage with before/after photos and keep insurers in the loop without the back-and-forth.</p>
          <ul>
            <li>Damage assessment with annotated photos</li>
            <li>Insurance-friendly estimates and approvals</li>
            <li>Paint mixing notes and refinish stages</li>
            <li>Long-running job timelines with weekly updates</li>
          </ul>
        </article>
        <article id="auto-detailing">
          <h2>For detailing studios and ceramic coating shops.</h2>
          <p>Package your services, schedule by bay and capture the perfect before/after gallery for every customer — ready to share by WhatsApp, email or social.</p>
          <ul>
            <li>Service packages: wash, polish, paint correction, coating</li>
            <li>Photo galleries attached to every job</li>
            <li>Booking deposits and online slot reservation</li>
            <li>Loyalty stamps for repeat detailing customers</li>
          </ul>
        </article>
        <article id="tyre-shops">
          <h2>Fast-paced tyre and wheel service.</h2>
          <p>Quick check-in, tyre size lookup and one-tap invoicing — designed for the volume of a busy tyre bay.</p>
          <ul>
            <li>Tyre size and DOT tracking per vehicle</li>
            <li>Quick repair flow for puncture and rotation jobs</li>
            <li>Wheel alignment readings before / after</li>
            <li>Inventory tracking by brand, size and pattern</li>
          </ul>
        </article>
        <article id="quick-lube">
          <h2>Sub-15-minute oil and fluid services.</h2>
          <p>Everything you need to keep the express lane moving — without paperwork slowing you down between cars.</p>
          <ul>
            <li>One-tap oil + filter packages with set prices</li>
            <li>Walk-in friendly check-in (no booking required)</li>
            <li>Service stickers and next-due reminders via WhatsApp</li>
            <li>Daily takings report at the end of every shift</li>
          </ul>
        </article>
        <article id="performance">
          <h2>For performance and modification specialists.</h2>
          <p>Document every modification, dyno run and tune revision per vehicle. Build a service log your enthusiast customers can be proud of.</p>
          <ul>
            <li>Build sheets with installed mods per vehicle</li>
            <li>Dyno results stored alongside the service record</li>
            <li>ECU tune revisions and rollback notes</li>
            <li>Custom parts sourcing with markup tracking</li>
          </ul>
        </article>
        <article id="ev">
          <h2>Service centers built around the EV.</h2>
          <p>Battery health checks, software updates and high-voltage safety procedures — managed with the same job card flow as combustion repairs.</p>
          <ul>
            <li>Battery state-of-health logging per visit</li>
            <li>High-voltage isolation and safety checklists</li>
            <li>Charging port and cable diagnostics</li>
            <li>OEM software update tracking</li>
          </ul>
        </article>
        <article id="fleet">
          <h2>Keep entire fleets on the road.</h2>
          <p>Manage hundreds of vehicles for one corporate client. Schedule preventive maintenance, batch invoice the fleet account and keep downtime under control.</p>
          <ul>
            <li>Bulk-import vehicles per fleet account</li>
            <li>Preventive maintenance schedules by mileage or date</li>
            <li>Consolidated monthly invoicing per fleet</li>
            <li>Downtime and uptime reporting per vehicle</li>
          </ul>
        </article>
      </section>
    </main>`,

  "/about": `
    <main>
      <section>
        <h1>What does ceeda mean?</h1>
        <p>In Gulf Arabic slang and Urdu, ceeda (سیدا) means <em>straight, keep going</em>. Eyes forward. No detours. It's the direction you give a driver when the road is clear — and the mindset we built this platform on.</p>
      </section>
      <section>
        <h2>Al Quoz made us.</h2>
        <p>Al Quoz is Dubai's industrial heartbeat — a maze of warehouses, paint shops, tyre bays, and independent garages that keep the city's cars moving. Walk down any block and you'll find a mechanic with twenty years of expertise, a clipboard, and a phone held together with tape.</p>
        <p>ceeda was founded there, inside a real workshop, watching how great technicians struggled with the parts of running a business that weren't their craft — follow-up calls they forgot to make, invoices scrawled on paper, customers who had no idea their car was ready. The work was excellent. The operations weren't.</p>
        <p>We asked a simple question: <strong>what if the tools matched the talent?</strong></p>
      </section>
      <section>
        <ul>
          <li><strong>2023</strong> — Founded</li>
          <li><strong>UAE</strong> — Origin</li>
          <li><strong>200+</strong> — Shops using ceeda</li>
        </ul>
      </section>
      <section>
        <h2>A digital platform built for car services — not adapted from something else.</h2>
        <p>Most workshop software was designed in the West, for Western workflows, and bolted onto the Gulf market as an afterthought. Businesses here deserve software that understands how they actually work — Arabic-speaking clients, WhatsApp-first communication, the way a booking flows from inspection to quotation to job to invoice in a single visit.</p>
        <p>We're building the operating system for automotive service businesses across the Gulf and beyond. Every feature we ship — bookings, job tracking, live inspections, instant invoicing, customer comms via WhatsApp — comes from watching real shops and listening to what they actually need.</p>
      </section>
      <section>
        <h2>Our principles</h2>
        <article>
          <h3>Built for the craft</h3>
          <p>Every screen is designed around how a workshop actually operates — from the front desk advisor to the technician on the floor.</p>
        </article>
        <article>
          <h3>Fast, not fussy</h3>
          <p>Check in a customer in under 30 seconds. Invoice a job in one click. Speed is a feature.</p>
        </article>
        <article>
          <h3>Made for this region</h3>
          <p>Built with an understanding of Gulf business culture, communication preferences, and the realities of running a workshop in the UAE and GCC.</p>
        </article>
      </section>
      <a href="/register">See it in action — start free</a>
    </main>`,

  "/docs": `
    <main>
      <h1>ceeda Documentation</h1>
      <p>Everything you need to set up your shop, run your team, and grow with ceeda. Start with the quickstart, then dive into the modules you use most.</p>
      <nav>
        <a href="/docs#quickstart">Quickstart in 5 minutes</a>
        <a href="/docs#core-concepts">How ceeda thinks</a>
        <a href="/docs#bookings">Bookings</a>
        <a href="/docs#service-jobs">Service Jobs</a>
        <a href="/docs#quick-repair">Quick Repair</a>
        <a href="/docs#inspections">Inspections</a>
        <a href="/docs#quotations">Quotations</a>
        <a href="/docs#invoices">Invoices</a>
        <a href="/docs#customers">Customers &amp; Vehicles</a>
        <a href="/docs#team">Team</a>
        <a href="/docs#settings">Settings</a>
        <a href="/docs#technician-app">Technician App</a>
        <a href="/docs#faq">FAQ</a>
      </nav>
      <section id="introduction">
        <h2>What is ceeda?</h2>
        <p><strong>ceeda</strong> is the operating system for modern auto workshops. It replaces the patchwork of spreadsheets, paper job cards, and group chats most shops use today with a single platform that covers bookings, inspections, quotations, job tracking and invoicing.</p>
        <p>Each shop on ceeda gets its own private workspace (a tenant), with its own users, customers, vehicles, services and pricing. Your data is isolated from every other shop on the platform.</p>
        <h3>Who it's for</h3>
        <p>ceeda is built for automotive service businesses of all sizes: independent garages, body shops, tyre centres, detailing studios, EV service centres, quick-lube outlets, and fleet maintenance operations across the UAE and GCC.</p>
      </section>
      <section id="quickstart">
        <h2>Quickstart</h2>
        <ol>
          <li>Sign up and create your shop at ceeda.me/register</li>
          <li>Add your team members and assign roles</li>
          <li>Set up your services catalogue and pricing</li>
          <li>Take your first booking or walk-in</li>
          <li>Create a job card, add parts and labour</li>
          <li>Generate and send your first invoice</li>
        </ol>
      </section>
      <section id="core-concepts">
        <h2>Core concepts</h2>
        <p>ceeda organises work around four main objects: Bookings → Service Jobs → Quotations → Invoices. Each flows naturally into the next, giving you a complete audit trail from first contact to payment.</p>
      </section>
    </main>`,

  "/legal": `
    <main>
      <h1>Terms &amp; Privacy</h1>
      <p>Everything you need to know about how ceeda works and how we handle your data.</p>
      <nav>
        <a href="/legal#terms">Terms of Service</a>
        <a href="/legal#privacy">Privacy Policy</a>
      </nav>
    </main>`,
  "/demo": `
    <main>
      <h1>Request a ceeda product demo</h1>
      <p>Tell us about your workshop and request a preferred time for a one-to-one walkthrough of ceeda. Demo requests are reviewed before a meeting is confirmed.</p>
      <a href="/demo">Request a demo</a>
    </main>`,
  "/register": `
    <main>
      <h1>Create your ceeda workshop account</h1>
      <p>Get your automotive workshop set up with ceeda. Start by creating your account, then select your shop type, add business details and services, and choose a plan to launch your workshop.</p>
      <p>All plans include a 14-day free trial. No credit card is required to get started.</p>
      <a href="/register">Create your workshop account</a>
      <a href="/pricing">Compare plans</a>
      <a href="/auth">Already have an account? Sign in</a>
    </main>`,
  "/auth": `
    <main>
      <h1>Sign in to ceeda</h1>
      <p>Access your workshop's bookings, jobs, customers, and invoices by signing in to your ceeda account.</p>
      <a href="/register">New to ceeda? Create your workshop account</a>
      <a href="/">Back to ceeda home</a>
    </main>`,
};

const PRICING_FAQ_SCHEMA = JSON.stringify({
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: [
    ["Can I switch plans anytime?", "Yes. Upgrade or downgrade from billing settings. Changes take effect at the next billing cycle."],
    ["Is there a setup fee?", "No. Get started in under 5 minutes. No setup fee, no contracts."],
    ["What payment methods do you accept?", "All major cards via Stripe. Bank transfer available on Enterprise."],
    ["Can I export my data?", "Anytime. Export clients, bookings, and invoices as CSV."],
    ["Is my data secure?", "Encrypted in transit and at rest. ISO 27001-certified infrastructure."],
    ["Do you support multiple locations?", "Yes, on Enterprise. Contact us for multi-location pricing."],
    ["What's included in the free trial?", "Full access to your chosen plan for 14 days. No credit card needed."],
    ["Can I use ceeda in Arabic?", "Arabic (RTL) support is on the roadmap. Contact us if you need it sooner."],
  ].map(([name, text]) => ({
    "@type": "Question",
    name,
    acceptedAnswer: { "@type": "Answer", text },
  })),
});

function publicRoutePath(routePath: string): string {
  if (routePath === "/auth" || routePath.startsWith("/auth/")) return "/auth";
  if (routePath === "/register/") return "/register";
  return routePath;
}
function injectMeta(html: string, routePath: string): string {
  const meta = ROUTE_META[publicRoutePath(routePath)] ?? FALLBACK_META;

  // Escape for safe insertion into HTML attribute values
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

  const tags = [
    `<title>${esc(meta.title)}</title>`,
    `<meta name="description" content="${esc(meta.description)}" />`,
    `<link rel="canonical" href="${esc(meta.canonical)}" />`,
    ...(meta.noindex ? [`<meta name="robots" content="noindex, follow" />`] : []),
    // Open Graph
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="ceeda" />`,
    `<meta property="og:locale" content="${esc(meta.ogLocale ?? DEFAULT_OG_LOCALE)}" />`,
    `<meta property="og:title" content="${esc(meta.title)}" />`,
    `<meta property="og:description" content="${esc(meta.description)}" />`,
    `<meta property="og:url" content="${esc(meta.canonical)}" />`,
    `<meta property="og:image" content="${esc(meta.ogImage ?? DEFAULT_OG_IMAGE)}" />`,
    // Twitter / X card
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${esc(meta.title)}" />`,
    `<meta name="twitter:description" content="${esc(meta.description)}" />`,
    `<meta name="twitter:image" content="${esc(meta.ogImage ?? DEFAULT_OG_IMAGE)}" />`,
    ...(routePath === "/pricing"
      ? [`<script type="application/ld+json" id="ld-faq-page">${PRICING_FAQ_SCHEMA}</script>`]
      : []),
  ].join("\n    ");

  // Strip all hardcoded tags from index.html that we are replacing,
  // then insert the correct per-route set just before </head>.
  return html
    .replace(/<title>[^<]*<\/title>/, "")
    .replace(/<meta\s+name="description"[^>]*\/>/gi, "")
    .replace(/<link\s+rel="canonical"[^>]*\/>/gi, "")
    .replace(/<meta\s+property="og:[^"]*"[^>]*\/>/gi, "")
    .replace(/<meta\s+name="twitter:[^"]*"[^>]*\/>/gi, "")
    .replace("</head>", `  ${tags}\n  </head>`);
}

/**
 * Inject pre-rendered static body content into the root div.
 * Crawlers that don't execute JavaScript will see actual page content.
 * React replaces this content when it hydrates on the client.
 */
/**
 * Only crawlers get the pre-rendered body. Real visitors must get the empty
 * root div — otherwise they see a flash of unstyled text before React mounts.
 */
const BOT_UA =
  /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|whatsapp|telegram|twitterbot|linkedinbot|pinterest|embedly|quora|vkshare|discordbot|duckduck|baidu|yandex|petalbot|semrush|ahrefs|screaming.?frog|lighthouse|headlesschrome/i;

function isBot(userAgent: string | undefined): boolean {
  return !!userAgent && BOT_UA.test(userAgent);
}

function injectBody(html: string, routePath: string, userAgent?: string): string {
  if (!isBot(userAgent)) return html;
  // Auth subroutes include reset and OAuth callbacks; don't describe them as sign-in.
  const bodyPath = routePath === "/auth/" || routePath === "/register/"
    ? publicRoutePath(routePath)
    : routePath;
  const body = PAGE_BODY[bodyPath];
  if (!body) return html;
  // Replace the empty root div with one that contains the static content.
  // The `data-ssr` attribute is a marker so client-side code could detect it.
  return html.replace(
    '<div id="root"></div>',
    `<div id="root" data-ssr="true">${body}\n  </div>`,
  );
}

/* ─── Express app ─────────────────────────────────────────────────────────── */

const app = express();
const httpServer = createServer(app);

// robots.txt — must be text/plain; served before Vite or static middleware
app.get("/robots.txt", (_req, res) => {
  const file = path.resolve(__dirname, "public/sitemap.xml");
  res.type("text/plain").sendFile(file);
});

// sitemap.xml — must be application/xml
app.get("/sitemap.xml", (_req, res) => {
  const file = path.resolve(__dirname, "public/sitemap.xml");
  res.type("application/xml").sendFile(file);
});

/* ─── Dev mode: Vite middleware ───────────────────────────────────────────── */

if (isDev) {
  const { createServer: createViteServer } = await import("vite");

  const vite = await createViteServer({
    configFile: path.resolve(__dirname, "vite.config.ts"),
    server: {
      middlewareMode: true,
      hmr: {
        server: httpServer,
        ...(process.env.REPLIT_DEV_DOMAIN
          ? { host: process.env.REPLIT_DEV_DOMAIN, protocol: "wss", clientPort: 443 }
          : {}),
      },
    },
    appType: "custom",
  });

  // Let Vite handle JS, CSS, HMR, and static assets from public/
  app.use(vite.middlewares);

  // Catch-all: serve the SPA shell with injected meta
  app.use(async (req, res, next) => {
    try {
      const rawTemplate = fs.readFileSync(
        path.resolve(__dirname, "index.html"),
        "utf-8",
      );
      // Vite applies its own transforms (e.g. HMR client injection)
      const template = await vite.transformIndexHtml(req.originalUrl, rawTemplate);
      const withMeta = injectMeta(template, req.path);
      const html = injectBody(withMeta, req.path, req.headers["user-agent"]);
      res.status(200).set({ "Content-Type": "text/html", "Cache-Control": "no-store" }).end(html);
    } catch (err) {
      // Let Vite fix the stack trace
      if (err instanceof Error) vite.ssrFixStacktrace(err);
      next(err);
    }
  });
} else {
  /* ─── Production mode: static files ─────────────────────────────────────── */

  const distDir = path.resolve(__dirname, "dist/public");

  app.use(
    express.static(distDir, {
      // Don't fall through to the SPA handler for actual files
      index: false,
    }),
  );

  // Read the template once at startup — no disk I/O per request.
  const template = fs.readFileSync(path.resolve(distDir, "index.html"), "utf-8");

  // SPA catch-all with injected meta
  app.use((req, res) => {
    const withMeta = injectMeta(template, req.path);
    const html = injectBody(withMeta, req.path, req.headers["user-agent"]);
    res.status(200).set({ "Content-Type": "text/html" }).end(html);
  });
}

/* ─── Start ───────────────────────────────────────────────────────────────── */

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`ceeda web-app server listening on port ${PORT}`);
});
