import { Router } from "express";
import { randomBytes, scryptSync, scrypt, timingSafeEqual, createHmac } from "crypto";
import {
  db, tenantsTable, usersTable, auditLogsTable, featureFlagsTable,
  clientsTable, vehiclesTable, bookingsTable, jobsTable, invoicesTable,
  planCatalogTable, supportTicketsTable, demoRequestsTable,
} from "@workspace/db";
import { invalidateAllTenants } from "../lib/authCache.js";
import {
  eq, ilike, isNull, count, desc, and, or, sql, ne, sum, asc,
} from "drizzle-orm";
import { sendPlatformEmail, adminInviteEmailHtml } from "../services/email";
import { listApolloContactStages, syncApolloDemoRequest, updateApolloContactStage } from "../services/apolloDemo";
import { readPricingContent, savePricingContent } from "../lib/pricingContent";
import { UpdatePricingContentBody } from "@workspace/api-zod";
import { pricingReadCache } from "../lib/pricingReadCache";

const router = Router();

// ────────────────────────────────────────────────────────────────────────
// GLOBAL ADMIN GUARD
// Protect all /admin/* except auth endpoints and seed-super-admin.
// ────────────────────────────────────────────────────────────────────────
router.use(async (req, res, next) => {
  const path = req.path;
  // Only guard /admin/* paths — let all other routes fall through
  if (!path.startsWith("/admin/")) return next();
  // Auth endpoints and seed super-admin are self-secured
  if (
    path.startsWith("/admin/auth/") ||
    path === "/admin/seed-super-admin"
  ) {
    return next();
  }
  return requirePlatformAdmin(req, res, next);
});

// ────────────────────────────────────────────────────────────────────────
// CRYPTO HELPERS
// All admin auth tokens are HMAC-SHA256 signed with ADMIN_SESSION_SECRET.
// ────────────────────────────────────────────────────────────────────────
const _adminSecret: string = (() => {
  const s = process.env.ADMIN_SESSION_SECRET;
  if (s) return s;
  // Derive a stable, domain-separated admin secret from SESSION_SECRET rather
  // than generating an ephemeral key (which silently invalidated all admin
  // sessions on every restart / autoscale event).
  const base = process.env.SESSION_SECRET;
  if (base) {
    console.warn("[admin] ADMIN_SESSION_SECRET is not set — deriving admin signing key from SESSION_SECRET.");
    return createHmac("sha256", base).update("ceeda-admin-session-v1").digest("hex");
  }
  // Fail loudly: never boot with an unsigned/ephemeral admin auth surface.
  throw new Error("[admin] ADMIN_SESSION_SECRET or SESSION_SECRET must be set to sign admin session tokens.");
})();

const ADMIN_SESSION_COOKIE = "admin_session";
const SESSION_TTL_MS       = 8  * 60 * 60 * 1000;  // 8 hours
const INVITE_TTL_MS        = 72 * 60 * 60 * 1000;  // 72 hours

function signToken(payload: Record<string, unknown>): string {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig  = createHmac("sha256", _adminSecret).update(data).digest("base64url");
  return `${data}.${sig}`;
}

function verifyToken<T extends Record<string, unknown>>(token: string): T | null {
  try {
    const dot     = token.lastIndexOf(".");
    if (dot === -1) return null;
    const data    = token.slice(0, dot);
    const sig     = token.slice(dot + 1);
    const expSig  = createHmac("sha256", _adminSecret).update(data).digest("base64url");
    const sBuf    = Buffer.from(sig,    "base64url");
    const eBuf    = Buffer.from(expSig, "base64url");
    if (sBuf.length !== eBuf.length || !timingSafeEqual(sBuf, eBuf)) return null;
    const parsed  = JSON.parse(Buffer.from(data, "base64url").toString("utf8")) as T & { exp?: number };
    if (typeof parsed.exp === "number" && parsed.exp < Date.now()) return null;
    return parsed as T;
  } catch {
    return null;
  }
}

// Session token — issued on successful login, stored in HttpOnly cookie.
function generateSessionToken(userId: string): string {
  return signToken({ userId, exp: Date.now() + SESSION_TTL_MS });
}

// Issue the admin session cookie on any response (also used by the Google
// OAuth callback so platform-staff users get an admin-console session).
export function issueAdminSessionCookie(res: { cookie: (name: string, value: string, opts: Record<string, unknown>) => void }, userId: string): void {
  const sessionToken = generateSessionToken(userId);
  res.cookie(ADMIN_SESSION_COOKIE, sessionToken, {
    httpOnly: true,
    secure:   process.env.NODE_ENV === "production",
    sameSite: "strict",
    maxAge:   SESSION_TTL_MS,
    path:     "/",
  });
}

// Invite token — issued when creating/resetting a platform user.
// Bound to the user's current updated_at timestamp so the token is
// automatically invalidated once the password is set (which bumps updated_at).
function generateInviteToken(userId: string, email: string, updatedAt: Date): string {
  return signToken({
    userId,
    email,
    updatedAt: updatedAt.toISOString(),
    exp: Date.now() + INVITE_TTL_MS,
  });
}

function verifyInviteToken(token: string): { userId: string; email: string; updatedAt: string } | null {
  const data = verifyToken<{ userId: string; email: string; updatedAt: string }>(token);
  if (!data?.userId || !data?.email || !data?.updatedAt) return null;
  return data;
}

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, stored: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const [salt, hash] = stored.split(":");
      if (!salt || !hash) return resolve(false);
      scrypt(password, salt, 64, (err, derived) => {
        if (err) return resolve(false);
        try {
          resolve(timingSafeEqual(Buffer.from(hash, "hex"), derived));
        } catch { resolve(false); }
      });
    } catch { resolve(false); }
  });
}

/* ─────────────────────────────────────────────────────────────────────────
   HELPERS
───────────────────────────────────────────────────────────────────────── */

function resolveAdminUser(req: any) {
  return req.headers["x-admin-user"] ?? "platform-admin";
}

const verifiedAdminRequests = new WeakSet<object>();

async function requirePlatformAdmin(req: any, res: any, next: any) {
  // The router guard and individual routes both invoke this middleware.
  // Reuse verification only within this exact request, never across sessions.
  if (verifiedAdminRequests.has(req)) return next();
  const sessionToken = req.cookies?.[ADMIN_SESSION_COOKIE] as string | undefined;
  if (!sessionToken) return res.status(401).json({ error: "Not authenticated." });

  const tokenData = verifyToken<{ userId: string }>(sessionToken);
  if (!tokenData?.userId) return res.status(401).json({ error: "Session expired." });

  const user = await db
    .select({ id: usersTable.id, role: usersTable.role, name: usersTable.name, is_active: usersTable.is_active })
    .from(usersTable)
    .where(
      and(
        eq(usersTable.id, tokenData.userId),
        isNull(usersTable.tenant_id),
        isNull(usersTable.deleted_at),
        sql`${usersTable.role} IN ('platform_admin','platform_support','platform_readonly','platform_finance')`,
      )
    )
    .limit(1)
    .then((r) => r[0] ?? null);

  if (!user || !user.is_active) {
    res.clearCookie(ADMIN_SESSION_COOKIE);
    return res.status(401).json({ error: "Session expired." });
  }

  req.adminUser = user;
  verifiedAdminRequests.add(req);
  next();
}

// Stricter gate — only platform_admin may perform write operations on
// platform users (create, edit, delete, reset password).
function requirePlatformAdminOnly(req: any, res: any, next: any) {
  if (req.adminUser?.role !== "platform_admin") {
    return res.status(403).json({ error: "Insufficient permissions. Platform admin role required." });
  }
  next();
}

function resolveAdminIp(req: any) {
  return (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim()
    ?? req.socket.remoteAddress
    ?? "unknown";
}

const DEMO_REQUEST_STATUSES = ["requested", "contacted", "demo_scheduled", "qualified", "won", "lost"] as const;
type DemoRequestStatus = typeof DEMO_REQUEST_STATUSES[number];

/* ─────────────────────────────────────────────────────────────────────────
   GET /admin/demo-requests
   Latest demo request leads for the platform admin inbox
───────────────────────────────────────────────────────────────────────── */
router.get("/admin/demo-requests", async (_req, res) => {
  const requests = await db
    .select({
      id: demoRequestsTable.id,
      name: demoRequestsTable.name,
      email: demoRequestsTable.email,
      phone: demoRequestsTable.phone,
      workshop: demoRequestsTable.workshop,
      team_size: demoRequestsTable.team_size,
      notes: demoRequestsTable.notes,
      preferred_at: demoRequestsTable.preferred_at,
      status: demoRequestsTable.status,
      apollo_contact_id: demoRequestsTable.apollo_contact_id,
      apollo_stage_id: demoRequestsTable.apollo_stage_id,
      apollo_sync_error: demoRequestsTable.apollo_sync_error,
      created_at: demoRequestsTable.created_at,
      updated_at: demoRequestsTable.updated_at,
    })
    .from(demoRequestsTable)
    .orderBy(desc(demoRequestsTable.created_at))
    .limit(100);

  return res.json({ requests });
});

/* ─────────────────────────────────────────────────────────────────────────
   PATCH /admin/demo-requests/:id/status
   Update a lead's pipeline status (not appointment confirmation)
───────────────────────────────────────────────────────────────────────── */
router.patch("/admin/demo-requests/:id/status", async (req, res) => {
  const { id } = req.params;
  if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return res.status(400).json({ error: "A valid demo request id is required." });
  }
  const status = (req.body as { status?: unknown })?.status;
  if (typeof status !== "string" || !DEMO_REQUEST_STATUSES.includes(status as DemoRequestStatus)) {
    return res.status(400).json({ error: `status must be one of: ${DEMO_REQUEST_STATUSES.join(", ")}` });
  }

  const [request] = await db
    .update(demoRequestsTable)
    .set({ status, updated_at: new Date() })
    .where(eq(demoRequestsTable.id, id))
    .returning({
      id: demoRequestsTable.id,
      status: demoRequestsTable.status,
      updated_at: demoRequestsTable.updated_at,
    });

  if (!request) return res.status(404).json({ error: "Demo request not found." });
  return res.json({ request });
});

router.get("/admin/apollo/contact-stages", async (_req, res) => {
  try {
    return res.json({ stages: await listApolloContactStages() });
  } catch {
    return res.status(503).json({ error: "Apollo contact stages are unavailable." });
  }
});

router.post("/admin/demo-requests/:id/apollo-sync", async (req, res) => {
  const id = req.params.id;
  if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return res.status(400).json({ error: "Invalid request id." });
  const [lead] = await db.select().from(demoRequestsTable).where(eq(demoRequestsTable.id, id)).limit(1);
  if (!lead) return res.status(404).json({ error: "Demo request not found." });
  await syncApolloDemoRequest(lead);
  const [updated] = await db.select().from(demoRequestsTable).where(eq(demoRequestsTable.id, id)).limit(1);
  if (!updated.apollo_contact_id) return res.status(503).json({ error: updated.apollo_sync_error ?? "Apollo sync failed." });
  return res.json({ contactId: updated.apollo_contact_id, stageId: updated.apollo_stage_id });
});

router.patch("/admin/demo-requests/:id/apollo-stage", async (req, res) => {
  const id = req.params.id;
  const stageId = req.body?.stageId;
  if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) || typeof stageId !== "string") {
    return res.status(400).json({ error: "A valid request and stage are required." });
  }
  const [lead] = await db.select().from(demoRequestsTable).where(eq(demoRequestsTable.id, id)).limit(1);
  if (!lead) return res.status(404).json({ error: "Demo request not found." });
  if (!lead.apollo_contact_id) return res.status(409).json({ error: "Sync this lead with Apollo first." });
  try {
    const stages = await listApolloContactStages();
    if (!stages.some((stage) => stage.id === stageId)) return res.status(400).json({ error: "Unknown Apollo contact stage." });
    await updateApolloContactStage(lead.apollo_contact_id, stageId);
    await db.update(demoRequestsTable).set({ apollo_stage_id: stageId, updated_at: new Date() })
      .where(eq(demoRequestsTable.id, id));
    return res.json({ stageId });
  } catch {
    return res.status(503).json({ error: "Could not update Apollo contact stage. Please try again." });
  }
});

/* ─────────────────────────────────────────────────────────────────────────
   GET /admin/stats
   Platform-level KPIs (total tenants, active users, per-plan breakdown)
───────────────────────────────────────────────────────────────────────── */
router.get("/admin/stats", async (_req, res) => {
  const [[tenantStats], [userStats], planRows, statusRows, ticketRows, [{ unread }], catalogRows] = await Promise.all([
    db.select({ total: count() })
      .from(tenantsTable)
      .where(isNull(tenantsTable.deleted_at)),

    db.select({ total: count() })
      .from(usersTable)
      .where(and(isNull(usersTable.deleted_at), eq(usersTable.is_active, true))),

    db.select({ plan: tenantsTable.plan, cnt: count() })
      .from(tenantsTable)
      .where(isNull(tenantsTable.deleted_at))
      .groupBy(tenantsTable.plan),

    db.select({ status: tenantsTable.status, cnt: count() })
      .from(tenantsTable)
      .where(isNull(tenantsTable.deleted_at))
      .groupBy(tenantsTable.status),

    db.select({ status: supportTicketsTable.status, cnt: count() })
      .from(supportTicketsTable)
      .groupBy(supportTicketsTable.status),

    db.select({ unread: count() })
      .from(supportTicketsTable)
      .where(and(
        isNull(supportTicketsTable.acknowledged_at),
        sql`${supportTicketsTable.status} IN ('open','in_progress','waiting_on_customer')`,
      )),

    db.select({
        plan_key:      planCatalogTable.plan_key,
        name:          planCatalogTable.name,
        monthly_price: planCatalogTable.monthly_price,
        sort_order:    planCatalogTable.sort_order,
      })
      .from(planCatalogTable)
      .orderBy(asc(planCatalogTable.sort_order)),
  ]);

  const byPlan   = Object.fromEntries(planRows.map((r) => [r.plan, Number(r.cnt)]));
  const byStatus = Object.fromEntries(statusRows.map((r) => [r.status, Number(r.cnt)]));
  const byTicket = Object.fromEntries(ticketRows.map((r) => [r.status, Number(r.cnt)]));

  // Price lookup from plan_catalog — the single source of truth for plans.
  const plans = catalogRows.map((p) => ({
    plan_key:      p.plan_key,
    name:          p.name,
    monthly_price: p.monthly_price != null ? Number(p.monthly_price) : 0,
  }));
  const priceMap = new Map(plans.map((p) => [p.plan_key, p.monthly_price]));

  // MRR = every tenant's plan priced from the catalog (unknown plans count as 0).
  const mrrEstimate = planRows.reduce(
    (acc, r) => acc + Number(r.cnt) * (priceMap.get(r.plan) ?? 0),
    0,
  );

  return res.json({
    total_tenants: Number(tenantStats.total),
    active_users:  Number(userStats.total),
    by_plan:       byPlan,
    by_status:     byStatus,
    plans,
    mrr_estimate:  mrrEstimate,
    support: {
      open:        Number(byTicket.open ?? 0),
      in_progress: Number(byTicket.in_progress ?? 0),
      waiting:     Number(byTicket.waiting_on_customer ?? 0),
      resolved:    Number(byTicket.resolved ?? 0),
      unread:      Number(unread),
    },
  });
});

/* ─────────────────────────────────────────────────────────────────────────
   GET /admin/tenants
   Paginated tenant list with user counts
───────────────────────────────────────────────────────────────────────── */
router.get("/admin/tenants", async (req, res) => {
  const search = (req.query.search as string | undefined)?.trim() ?? "";
  const status = (req.query.status as string | undefined)?.trim() ?? "";
  const plan   = (req.query.plan   as string | undefined)?.trim() ?? "";
  const page   = Math.max(1, parseInt(req.query.page  as string ?? "1",  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit as string ?? "50", 10)));
  const offset = (page - 1) * limit;

  const conditions: Parameters<typeof and>[0][] = [isNull(tenantsTable.deleted_at)];
  if (search) {
    conditions.push(
      or(
        ilike(tenantsTable.name,  `%${search}%`),
        ilike(tenantsTable.slug,  `%${search}%`),
        ilike(tenantsTable.email, `%${search}%`),
      )!,
    );
  }
  if (status && status !== "all") {
    conditions.push(eq(tenantsTable.status, status as "trial" | "active" | "suspended" | "cancelled"));
  }
  if (plan && plan !== "all") {
    conditions.push(eq(tenantsTable.plan, plan));
  }

  const where = and(...conditions);

  const [tenantsRaw, [{ total }]] = await Promise.all([
    db
      .select({
        id: tenantsTable.id, slug: tenantsTable.slug, name: tenantsTable.name,
        plan: tenantsTable.plan, status: tenantsTable.status,
        country: tenantsTable.country, currency: tenantsTable.currency,
        email: tenantsTable.email, phone: tenantsTable.phone,
        logo_url: tenantsTable.logo_url, trial_ends_at: tenantsTable.trial_ends_at,
        created_at: tenantsTable.created_at,
      })
      .from(tenantsTable)
      .where(where)
      .orderBy(desc(tenantsTable.created_at))
      .limit(limit)
      .offset(offset),

    db.select({ total: count() }).from(tenantsTable).where(where),
  ]);

  if (tenantsRaw.length === 0) {
    return res.json({ tenants: [], total: Number(total), page, limit });
  }

  const tenantIds = tenantsRaw.map((t) => t.id);
  const tenantFilter = or(...tenantIds.map((id) => eq(usersTable.tenant_id, id)))!;

  const [
    userCounts, clientCounts, vehicleCounts,
    bookingCounts, inspectionCounts, completedJobCounts, revenueSums,
  ] = await Promise.all([
    db.select({ tenant_id: usersTable.tenant_id, n: count() })
      .from(usersTable)
      .where(and(isNull(usersTable.deleted_at), tenantFilter))
      .groupBy(usersTable.tenant_id),

    db.select({ tenant_id: clientsTable.tenant_id, n: count() })
      .from(clientsTable)
      .where(and(isNull(clientsTable.deleted_at), or(...tenantIds.map((id) => eq(clientsTable.tenant_id, id)))!))
      .groupBy(clientsTable.tenant_id),

    db.select({ tenant_id: vehiclesTable.tenant_id, n: count() })
      .from(vehiclesTable)
      .where(or(...tenantIds.map((id) => eq(vehiclesTable.tenant_id, id)))!)
      .groupBy(vehiclesTable.tenant_id),

    db.select({ tenant_id: bookingsTable.tenant_id, n: count() })
      .from(bookingsTable)
      .where(and(isNull(bookingsTable.deleted_at), or(...tenantIds.map((id) => eq(bookingsTable.tenant_id, id)))!))
      .groupBy(bookingsTable.tenant_id),

    db.select({ tenant_id: jobsTable.tenant_id, n: count() })
      .from(jobsTable)
      .where(and(eq(jobsTable.type, "inspection"), or(...tenantIds.map((id) => eq(jobsTable.tenant_id, id)))!))
      .groupBy(jobsTable.tenant_id),

    db.select({ tenant_id: jobsTable.tenant_id, n: count() })
      .from(jobsTable)
      .where(and(eq(jobsTable.status, "completed"), or(...tenantIds.map((id) => eq(jobsTable.tenant_id, id)))!))
      .groupBy(jobsTable.tenant_id),

    db.select({ tenant_id: invoicesTable.tenant_id, total: sql<string>`coalesce(sum(${invoicesTable.paid_amount}::numeric), 0)` })
      .from(invoicesTable)
      .where(or(...tenantIds.map((id) => eq(invoicesTable.tenant_id, id)))!)
      .groupBy(invoicesTable.tenant_id),
  ]);

  const m = <T extends { tenant_id: string | null; n: number }>(rows: T[]) =>
    new Map(rows.map((r) => [r.tenant_id, r.n]));

  const uMap  = m(userCounts);
  const cMap  = m(clientCounts);
  const vMap  = m(vehicleCounts);
  const bMap  = m(bookingCounts);
  const iMap  = m(inspectionCounts);
  const jMap  = m(completedJobCounts);
  const rMap  = new Map(revenueSums.map((r) => [r.tenant_id, parseFloat(r.total ?? "0")]));

  return res.json({
    tenants: tenantsRaw.map((t) => ({
      ...t,
      user_count:           uMap.get(t.id) ?? 0,
      client_count:         cMap.get(t.id) ?? 0,
      vehicle_count:        vMap.get(t.id) ?? 0,
      booking_count:        bMap.get(t.id) ?? 0,
      inspection_count:     iMap.get(t.id) ?? 0,
      completed_jobs_count: jMap.get(t.id) ?? 0,
      total_revenue:        rMap.get(t.id) ?? 0,
    })),
    total: Number(total),
    page,
    limit,
  });
});

/* ─────────────────────────────────────────────────────────────────────────
   GET /admin/tenants/:id
   Full tenant detail with users
───────────────────────────────────────────────────────────────────────── */
router.get("/admin/tenants/:id", async (req, res) => {
  const { id } = req.params;

  const [tenant] = await db
    .select()
    .from(tenantsTable)
    .where(and(eq(tenantsTable.id, id), isNull(tenantsTable.deleted_at)));

  if (!tenant) return res.status(404).json({ error: "Tenant not found" });

  const [users, stats] = await Promise.all([
    db.select({
        id: usersTable.id, name: usersTable.name, email: usersTable.email,
        role: usersTable.role, is_active: usersTable.is_active,
        last_login_at: usersTable.last_login_at, created_at: usersTable.created_at,
      })
      .from(usersTable)
      .where(and(eq(usersTable.tenant_id, id), isNull(usersTable.deleted_at)))
      .orderBy(desc(usersTable.created_at)),

    Promise.all([
      db.select({ n: count() }).from(clientsTable)
        .where(and(eq(clientsTable.tenant_id, id), isNull(clientsTable.deleted_at))),
      db.select({ n: count() }).from(vehiclesTable)
        .where(eq(vehiclesTable.tenant_id, id)),
      db.select({ n: count() }).from(bookingsTable)
        .where(and(eq(bookingsTable.tenant_id, id), isNull(bookingsTable.deleted_at))),
      db.select({ n: count() }).from(jobsTable)
        .where(and(eq(jobsTable.tenant_id, id), eq(jobsTable.type, "inspection"))),
      db.select({ n: count() }).from(jobsTable)
        .where(and(eq(jobsTable.tenant_id, id), eq(jobsTable.status, "completed"))),
      db.select({ total: sql<string>`coalesce(sum(${invoicesTable.paid_amount}::numeric), 0)` })
        .from(invoicesTable).where(eq(invoicesTable.tenant_id, id)),
    ]),
  ]);

  const [clientRes, vehicleRes, bookingRes, inspectionRes, completedJobRes, revenueRes] = stats;

  return res.json({
    tenant,
    users,
    stats: {
      client_count:         Number(clientRes[0]?.n         ?? 0),
      vehicle_count:        Number(vehicleRes[0]?.n        ?? 0),
      booking_count:        Number(bookingRes[0]?.n        ?? 0),
      inspection_count:     Number(inspectionRes[0]?.n     ?? 0),
      completed_jobs_count: Number(completedJobRes[0]?.n   ?? 0),
      total_revenue:        parseFloat(revenueRes[0]?.total ?? "0"),
    },
  });
});

/* ─────────────────────────────────────────────────────────────────────────
   PATCH /admin/tenants/:id
   Update plan / status / trial_ends_at
───────────────────────────────────────────────────────────────────────── */
router.patch("/admin/tenants/:id", requirePlatformAdmin, requirePlatformAdminOnly, async (req, res) => {
  const { id } = req.params;
  const { plan, status, trial_ends_at } = req.body as Record<string, string>;

  const patch: Record<string, unknown> = { updated_at: new Date() };
  if (plan)          patch.plan          = plan;
  if (status)        patch.status        = status;
  if (trial_ends_at) patch.trial_ends_at = new Date(trial_ends_at);

  if (Object.keys(patch).length === 1) {
    return res.status(400).json({ error: "Nothing to update" });
  }

  const [updated] = await db
    .update(tenantsTable)
    .set(patch as any)
    .where(and(eq(tenantsTable.id, id), isNull(tenantsTable.deleted_at)))
    .returning();

  if (!updated) return res.status(404).json({ error: "Tenant not found" });

  invalidateAllTenants();

  await db.insert(auditLogsTable).values({
    tenant_id:   id,
    user_id:     null,
    action:      "platform.tenant_updated",
    resource:    "tenant",
    resource_id: id,
    meta:        JSON.stringify({ patch }),
    ip_address:  resolveAdminIp(req),
    user_agent:  req.headers["user-agent"] ?? "",
  }).catch(() => {});

  return res.json({ tenant: updated });
});

/* ─────────────────────────────────────────────────────────────────────────
   GET /admin/flags
   List all feature flags (seeds defaults if table is empty)
───────────────────────────────────────────────────────────────────────── */
const DEFAULT_FLAGS = [
  {
    key: "whatsapp_integration",
    label: "WhatsApp Integration",
    description: "Enable WhatsApp Cloud API notifications for booking, job and invoice events",
  },
  {
    key: "online_payments",
    label: "Online Payments (Stripe)",
    description: "Allow tenants to send Stripe payment links on invoices",
  },
  {
    key: "ai_service_suggest",
    label: "AI Service Suggestions",
    description: "GPT-powered service recommendation engine on job cards",
  },
  {
    key: "multi_location",
    label: "Multi-location Support",
    description: "Enable multiple workshop branches per tenant account",
  },
  {
    key: "public_site",
    label: "Public Booking Site",
    description: "Customer-facing public booking and quote request pages",
  },
];

router.get("/admin/flags", async (_req, res) => {
  const flags = await db.select().from(featureFlagsTable).orderBy(featureFlagsTable.key);

  if (flags.length === 0) {
    await db.insert(featureFlagsTable).values(
      DEFAULT_FLAGS.map((f) => ({ ...f, enabled: false, rollout_pct: "0" })),
    ).onConflictDoNothing();
    const seeded = await db.select().from(featureFlagsTable).orderBy(featureFlagsTable.key);
    return res.json({ flags: seeded.filter((flag) => flag.key !== "sms_notifications") });
  }

  return res.json({ flags: flags.filter((flag) => flag.key !== "sms_notifications") });
});

/* ─────────────────────────────────────────────────────────────────────────
   PATCH /admin/flags/:key
   Toggle or update a feature flag
───────────────────────────────────────────────────────────────────────── */
router.patch("/admin/flags/:key", requirePlatformAdmin, requirePlatformAdminOnly, async (req, res) => {
  const { key } = req.params;
  if (key === "sms_notifications") return res.status(400).json({ error: "SMS notifications are no longer supported" });
  const { enabled, rollout_pct } = req.body as { enabled?: boolean; rollout_pct?: string };

  const patch: Record<string, unknown> = { updated_at: new Date() };
  if (enabled     !== undefined) patch.enabled     = enabled;
  if (rollout_pct !== undefined) patch.rollout_pct = String(rollout_pct);

  const [updated] = await db
    .update(featureFlagsTable)
    .set(patch)
    .where(eq(featureFlagsTable.key, key))
    .returning();

  if (!updated) return res.status(404).json({ error: "Flag not found" });

  return res.json({ flag: updated });
});

/* ─────────────────────────────────────────────────────────────────────────
   POST /admin/impersonate
   Initiate an impersonation session for a tenant user.
   Body: { tenant_slug, reason }
───────────────────────────────────────────────────────────────────────── */
router.post("/admin/impersonate", requirePlatformAdmin, (req: any, res, next) => {
  if (!["platform_admin", "platform_support"].includes(req.adminUser?.role)) {
    res.status(403).json({ error: "Insufficient permissions. Platform admin or support role required." });
    return;
  }
  next();
}, async (req, res) => {
  const { tenant_slug, reason } = req.body as { tenant_slug?: string; reason?: string };
  if (!tenant_slug) return res.status(400).json({ error: "tenant_slug is required" });
  if (!reason?.trim()) return res.status(400).json({ error: "reason is required for audit trail" });

  const [tenant] = await db
    .select({ id: tenantsTable.id, name: tenantsTable.name, slug: tenantsTable.slug })
    .from(tenantsTable)
    .where(and(eq(tenantsTable.slug, tenant_slug), isNull(tenantsTable.deleted_at)));

  if (!tenant) return res.status(404).json({ error: "Tenant not found" });

  await db.insert(auditLogsTable).values({
    tenant_id:   tenant.id,
    user_id:     null,
    action:      "platform.impersonate",
    resource:    "tenant",
    resource_id: tenant.id,
    meta:        JSON.stringify({
      admin:  resolveAdminUser(req),
      reason: reason.trim(),
      target_tenant: tenant.slug,
    }),
    ip_address: resolveAdminIp(req),
    user_agent: req.headers["user-agent"] ?? "",
  });

  const redirect_url = `/dashboard?tenant=${tenant.slug}&__impersonated=1`;
  return res.json({ success: true, tenant, redirect_url });
});

/* ─────────────────────────────────────────────────────────────────────────
   GET /admin/impersonation-log
   Last 50 impersonation audit events
───────────────────────────────────────────────────────────────────────── */
router.get("/admin/impersonation-log", async (_req, res) => {
  const rows = await db
    .select({
      id:          auditLogsTable.id,
      tenant_id:   auditLogsTable.tenant_id,
      meta:        auditLogsTable.meta,
      ip_address:  auditLogsTable.ip_address,
      created_at:  auditLogsTable.created_at,
    })
    .from(auditLogsTable)
    .where(eq(auditLogsTable.action, "platform.impersonate"))
    .orderBy(desc(auditLogsTable.created_at))
    .limit(50);

  const tenantIds = [...new Set(rows.map((r) => r.tenant_id).filter(Boolean))];
  const tenants = tenantIds.length
    ? await db
        .select({ id: tenantsTable.id, name: tenantsTable.name, slug: tenantsTable.slug })
        .from(tenantsTable)
        .where(or(...tenantIds.map((id) => eq(tenantsTable.id, id!)))!)
    : [];
  const tenantMap = new Map(tenants.map((t) => [t.id, t]));

  return res.json({
    log: rows.map((r) => ({
      ...r,
      tenant: r.tenant_id ? tenantMap.get(r.tenant_id) : null,
    })),
  });
});

/* ─────────────────────────────────────────────────────────────────────────
   POST /admin/auth/login
   Body: { email, password }
   Admin console login — only platform_admin users
───────────────────────────────────────────────────────────────────────── */
router.post("/admin/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body as { email?: string; password?: string };
    if (!email || !password) {
      return res.status(400).json({ error: "Email and password are required." });
    }

    const user = await db
      .select({
        id:            usersTable.id,
        name:          usersTable.name,
        email:         usersTable.email,
        role:          usersTable.role,
        is_active:     usersTable.is_active,
        password_hash: usersTable.password_hash,
      })
      .from(usersTable)
      .where(
        and(
          eq(usersTable.email, email.toLowerCase().trim()),
          isNull(usersTable.tenant_id),
          isNull(usersTable.deleted_at),
          sql`${usersTable.role} IN ('platform_admin','platform_support','platform_readonly','platform_finance')`,
        )
      )
      .limit(1)
      .then((r) => r[0] ?? null);

    if (!user) {
      return res.status(401).json({ error: "Incorrect email or password." });
    }

    if (!user.is_active) {
      return res.status(403).json({ error: "Account deactivated." });
    }

    if (!user.password_hash) {
      return res.status(401).json({ error: "Your account is not yet activated. Check your invite email for a setup link." });
    }

    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: "Incorrect email or password." });
    }

    await db.update(usersTable).set({ last_login_at: new Date() }).where(eq(usersTable.id, user.id));

    const sessionToken = generateSessionToken(user.id);
    res.cookie(ADMIN_SESSION_COOKIE, sessionToken, {
      httpOnly: true,
      secure:   process.env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge:   SESSION_TTL_MS,
      path:     "/",
    });

    return res.json({
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
    });
  } catch (err) {
    console.error("[admin/auth/login] error:", err);
    return res.status(500).json({ error: "Login failed. Please try again." });
  }
});

/* ─────────────────────────────────────────────────────────────────────────
   POST /admin/auth/set-password
   Body: { inviteToken, password }
   First-time password set for admin users who have no password yet.
   Requires the signed invite token delivered via the invite/reset email —
   no unauthenticated caller can obtain this token without email access.
   The token is bound to the user's updated_at timestamp so it is
   automatically invalidated once the password is set.
───────────────────────────────────────────────────────────────────────── */
router.post("/admin/auth/set-password", async (req, res) => {
  try {
    const { inviteToken, password } = req.body as { inviteToken?: string; password?: string };
    if (!inviteToken || !password) {
      return res.status(400).json({ error: "inviteToken and password are required." });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: "Password must be at least 8 characters." });
    }

    const tokenData = verifyInviteToken(inviteToken);
    if (!tokenData) {
      return res.status(401).json({ error: "Invalid or expired invite link. Request a new one from a platform admin." });
    }

    const { userId, email, updatedAt: tokenUpdatedAt } = tokenData;

    const user = await db
      .select({
        id:           usersTable.id,
        password_hash: usersTable.password_hash,
        role:         usersTable.role,
        updated_at:   usersTable.updated_at,
      })
      .from(usersTable)
      .where(
        and(
          eq(usersTable.id, userId),
          eq(usersTable.email, email.toLowerCase().trim()),
          isNull(usersTable.tenant_id),
          isNull(usersTable.deleted_at),
          sql`${usersTable.role} IN ('platform_admin','platform_support','platform_readonly','platform_finance')`,
        )
      )
      .limit(1)
      .then((r) => r[0] ?? null);

    if (!user) {
      return res.status(404).json({ error: "Admin user not found." });
    }

    if (user.updated_at.toISOString() !== tokenUpdatedAt) {
      return res.status(401).json({ error: "This invite link has already been used. Use login instead." });
    }

    if (user.password_hash) {
      return res.status(400).json({ error: "Password already set. Use login instead." });
    }

    const hashed = hashPassword(password);
    const now = new Date();
    await db.update(usersTable)
      .set({ password_hash: hashed, last_login_at: now, updated_at: now })
      .where(eq(usersTable.id, user.id));

    const sessionToken = generateSessionToken(user.id);
    res.cookie(ADMIN_SESSION_COOKIE, sessionToken, {
      httpOnly: true,
      secure:   process.env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge:   SESSION_TTL_MS,
      path:     "/",
    });

    return res.json({
      user: { id: user.id, email: email.toLowerCase().trim(), role: user.role },
    });
  } catch (err) {
    console.error("[admin/auth/set-password] error:", err);
    return res.status(500).json({ error: "Internal server error." });
  }
});

/* ─────────────────────────────────────────────────────────────────────────
   GET /admin/auth/me
   Reads identity from the admin_session cookie (set on login).
───────────────────────────────────────────────────────────────────────── */
router.get("/admin/auth/me", async (req, res) => {
  try {
    const sessionToken = req.cookies?.[ADMIN_SESSION_COOKIE] as string | undefined;
    if (!sessionToken) return res.status(401).json({ error: "Not authenticated." });

    const tokenData = verifyToken<{ userId: string }>(sessionToken);
    if (!tokenData?.userId) return res.status(401).json({ error: "Session expired." });

    const user = await db
      .select({
        id:        usersTable.id,
        name:      usersTable.name,
        email:     usersTable.email,
        role:      usersTable.role,
        is_active: usersTable.is_active,
      })
      .from(usersTable)
      .where(
        and(
          eq(usersTable.id, tokenData.userId),
          isNull(usersTable.tenant_id),
          isNull(usersTable.deleted_at),
          sql`${usersTable.role} IN ('platform_admin','platform_support','platform_readonly','platform_finance')`,
        )
      )
      .limit(1)
      .then((r) => r[0] ?? null);

    if (!user || !user.is_active) {
      res.clearCookie(ADMIN_SESSION_COOKIE);
      return res.status(401).json({ error: "Session expired." });
    }

    return res.json({ user: { id: user.id, name: user.name, email: user.email, role: user.role } });
  } catch (err) {
    console.error("[admin/auth/me] error:", err);
    return res.status(500).json({ error: "Internal server error." });
  }
});

/* ─────────────────────────────────────────────────────────────────────────
   POST /admin/auth/logout
   Clears the session cookie.
───────────────────────────────────────────────────────────────────────── */
router.post("/admin/auth/logout", (_req, res) => {
  res.clearCookie(ADMIN_SESSION_COOKIE, { path: "/" });
  return res.json({ ok: true });
});

/* ─────────────────────────────────────────────────────────────────────────
   GET /admin/users — list all platform staff
───────────────────────────────────────────────────────────────────────── */
router.get("/admin/users", requirePlatformAdmin, requirePlatformAdminOnly, async (_req, res) => {
  const rows = await db
    .select({
      id:            usersTable.id,
      name:          usersTable.name,
      email:         usersTable.email,
      role:          usersTable.role,
      is_active:     usersTable.is_active,
      last_login_at: usersTable.last_login_at,
      created_at:    usersTable.created_at,
    })
    .from(usersTable)
    .where(
      and(
        isNull(usersTable.tenant_id),
        isNull(usersTable.deleted_at),
        sql`${usersTable.role} IN ('platform_admin','platform_support','platform_readonly','platform_finance')`,
      )
    )
    .orderBy(desc(usersTable.created_at));

  return res.json({ users: rows });
});

/* ─────────────────────────────────────────────────────────────────────────
   POST /admin/users — invite / create a new platform user
   Body: { name, email, role }
───────────────────────────────────────────────────────────────────────── */
router.post("/admin/users", requirePlatformAdmin, requirePlatformAdminOnly, async (req, res) => {
  const { name, email, role } = req.body as {
    name?: string; email?: string; role?: string;
  };

  if (!name || !email || !role) {
    return res.status(400).json({ error: "name, email, and role are required." });
  }

  const validRoles = ["platform_admin", "platform_support", "platform_readonly", "platform_finance"];
  if (!validRoles.includes(role)) {
    return res.status(400).json({ error: `Invalid role. Must be one of: ${validRoles.join(", ")}` });
  }

  const existing = await db
    .select({ id: usersTable.id, deleted_at: usersTable.deleted_at })
    .from(usersTable)
    .where(eq(usersTable.email, email.toLowerCase().trim()))
    .limit(1)
    .then((r) => r[0] ?? null);

  let created;

  if (existing && !existing.deleted_at) {
    return res.status(409).json({ error: "A user with this email already exists." });
  }

  if (existing && existing.deleted_at) {
    const now = new Date();
    const [restored] = await db.update(usersTable).set({
      name,
      role:        role as any,
      is_active:   true,
      deleted_at:  null,
      password_hash: null,
      updated_at:  now,
    }).where(eq(usersTable.id, existing.id)).returning({
      id: usersTable.id, name: usersTable.name,
      email: usersTable.email, role: usersTable.role,
      is_active: usersTable.is_active, created_at: usersTable.created_at,
      updated_at: usersTable.updated_at,
    });
    created = restored;
  } else {
    const [inserted] = await db.insert(usersTable).values({
      email:     email.toLowerCase().trim(),
      name,
      role:      role as any,
      is_active: true,
    }).returning({
      id: usersTable.id, name: usersTable.name,
      email: usersTable.email, role: usersTable.role,
      is_active: usersTable.is_active, created_at: usersTable.created_at,
      updated_at: usersTable.updated_at,
    });
    created = inserted;
  }

  const inviteToken = generateInviteToken(created.id, created.email, created.updated_at);
  const baseUrl   = `${req.headers["x-forwarded-proto"] ?? "https"}://${req.headers.host ?? "www.ceeda.me"}`;
  const setupUrl  = `${baseUrl}/admin-console/auth?setup=${encodeURIComponent(inviteToken)}`;
  const html = adminInviteEmailHtml({
    userName: name,
    role: role,
    loginUrl: setupUrl,
  });

  sendPlatformEmail({
    to: email.toLowerCase().trim(),
    subject: "You've been invited to ceeda Platform Admin",
    html,
  }).catch((err) => console.error("[admin] invite email failed:", err));

  const { updated_at: _ua, ...userResponse } = created as any;
  return res.status(201).json({ user: userResponse });
});

/* ─────────────────────────────────────────────────────────────────────────
   POST /admin/users/:id/reset-password — clear password & send invite email
───────────────────────────────────────────────────────────────────────── */
router.post("/admin/users/:id/reset-password", requirePlatformAdmin, requirePlatformAdminOnly, async (req, res) => {
  const { id } = req.params;

  const user = await db
    .select({ id: usersTable.id, name: usersTable.name, email: usersTable.email, role: usersTable.role })
    .from(usersTable)
    .where(
      and(
        eq(usersTable.id, id),
        isNull(usersTable.tenant_id),
        isNull(usersTable.deleted_at),
      )
    )
    .limit(1)
    .then((r) => r[0] ?? null);

  if (!user) return res.status(404).json({ error: "User not found." });

  const resetAt = new Date();
  await db.update(usersTable)
    .set({ password_hash: null, updated_at: resetAt })
    .where(eq(usersTable.id, id));

  const inviteToken = generateInviteToken(user.id, user.email, resetAt);
  const baseUrl   = `${req.headers["x-forwarded-proto"] ?? "https"}://${req.headers.host ?? "www.ceeda.me"}`;
  const setupUrl  = `${baseUrl}/admin-console/auth?setup=${encodeURIComponent(inviteToken)}`;
  const html = adminInviteEmailHtml({
    userName: user.name,
    role: user.role,
    loginUrl: setupUrl,
  });

  sendPlatformEmail({
    to: user.email,
    subject: "Reset your ceeda Platform Admin password",
    html,
  }).catch((err) => console.error("[admin] reset password email failed:", err));

  return res.json({ success: true });
});

/* ─────────────────────────────────────────────────────────────────────────
   PATCH /admin/users/:id — update a platform user (role, is_active, name)
───────────────────────────────────────────────────────────────────────── */
router.patch("/admin/users/:id", requirePlatformAdmin, requirePlatformAdminOnly, async (req, res) => {
  const { id } = req.params;
  const updates: Record<string, any> = {};

  if (req.body.name !== undefined)      updates.name = req.body.name;
  if (req.body.role !== undefined) {
    const validRoles = ["platform_admin", "platform_support", "platform_readonly", "platform_finance"];
    if (!validRoles.includes(req.body.role)) {
      return res.status(400).json({ error: "Invalid role." });
    }
    updates.role = req.body.role;
  }
  if (req.body.is_active !== undefined) updates.is_active = req.body.is_active;

  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: "No fields to update." });
  }

  updates.updated_at = new Date();

  const [updated] = await db.update(usersTable).set(updates)
    .where(
      and(
        eq(usersTable.id, id),
        isNull(usersTable.tenant_id),
        isNull(usersTable.deleted_at),
      )
    )
    .returning({
      id: usersTable.id, name: usersTable.name,
      email: usersTable.email, role: usersTable.role,
      is_active: usersTable.is_active,
    });

  if (!updated) return res.status(404).json({ error: "User not found." });
  return res.json({ user: updated });
});

/* ─────────────────────────────────────────────────────────────────────────
   DELETE /admin/users/:id — soft-delete a platform user
───────────────────────────────────────────────────────────────────────── */
router.delete("/admin/users/:id", requirePlatformAdmin, requirePlatformAdminOnly, async (req, res) => {
  const { id } = req.params;

  const [deleted] = await db.update(usersTable)
    .set({ deleted_at: new Date(), is_active: false, updated_at: new Date() })
    .where(
      and(
        eq(usersTable.id, id),
        isNull(usersTable.tenant_id),
        isNull(usersTable.deleted_at),
      )
    )
    .returning({ id: usersTable.id });

  if (!deleted) return res.status(404).json({ error: "User not found." });
  return res.json({ success: true });
});

/* ─────────────────────────────────────────────────────────────────────────
   POST /admin/seed-super-admin  (idempotent — creates if not exists)
   Requires X-Bootstrap-Secret header matching the ADMIN_BOOTSTRAP_SECRET
   environment variable. If the env var is not set the endpoint is disabled
   entirely to prevent accidental exposure in production.
───────────────────────────────────────────────────────────────────────── */
router.post("/admin/seed-super-admin", async (req, res) => {
  const bootstrapSecret = process.env.ADMIN_BOOTSTRAP_SECRET;
  if (!bootstrapSecret) {
    return res.status(403).json({ error: "Bootstrap endpoint is disabled." });
  }
  const provided = req.headers["x-bootstrap-secret"] as string | undefined;
  if (!provided || provided !== bootstrapSecret) {
    return res.status(403).json({ error: "Invalid bootstrap secret." });
  }

  const SUPER_EMAIL = "ab.sadaqa@gmail.com";

  const existing = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(eq(usersTable.email, SUPER_EMAIL))
    .limit(1)
    .then((r) => r[0] ?? null);

  if (existing) {
    return res.json({ message: "Super admin already exists." });
  }

  await db.insert(usersTable).values({
    email:     SUPER_EMAIL,
    name:      "Platform Admin",
    role:      "platform_admin",
    is_active: true,
  });

  return res.json({ message: "Super admin created. Must set password on first login." });
});

/* ─────────────────────────────────────────────────────────────────────────
   PLAN CATALOG (admin CRUD)
───────────────────────────────────────────────────────────────────────── */

/* ─── POST /admin/plans — create a new plan ──────────────────────────── */
/** Enforced monthly job limit: undefined = unchanged, null/"" = unlimited, else a whole number 1–100000. */
function parseJobLimit(value: unknown): { ok: true; value: number | null | undefined } | { ok: false } {
  if (value === undefined) return { ok: true, value: undefined };
  if (value === null || value === "") return { ok: true, value: null };
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 100_000 ? { ok: true, value: n } : { ok: false };
}
const JOB_LIMIT_ERROR = "Monthly job limit must be a whole number from 1 to 100,000, or empty for unlimited.";

function validPlanPricing(body: any): boolean {
  return [body.monthly_price, body.annual_price].every(value =>
    value === undefined || value === null || value === "" ||
    ((typeof value === "number" || typeof value === "string") && Number.isFinite(Number(value)) && Number(value) >= 0)
  ) && (body.name === undefined || (typeof body.name === "string" && body.name.trim().length > 0));
}

router.get("/admin/pricing-content", requirePlatformAdmin, async (_req, res) => {
  res.json(await readPricingContent());
});

router.put("/admin/pricing-content", requirePlatformAdmin, async (req: any, res) => {
  if (!["platform_admin", "platform_finance"].includes(req.adminUser?.role)) {
    res.status(403).json({ error: "Insufficient permissions." }); return;
  }
  const parsed = UpdatePricingContentBody.safeParse(req.body);
  if (!parsed.success || Object.keys(parsed.data.plan_features).length > 100) {
    res.status(400).json({ error: "Invalid pricing features or icons." }); return;
  }
  const lists = [parsed.data.shared_features ?? [], ...Object.values(parsed.data.plan_features)];
  if (lists.some(list => list.some(f => !f.text.trim()) || new Set(list.map(f => f.text.trim().toLowerCase())).size !== list.length)) {
    res.status(400).json({ error: "Feature names must be non-empty and unique within each section." }); return;
  }
  res.json(await savePricingContent(parsed.data));
});

router.post("/admin/plans", requirePlatformAdmin, async (req: any, res) => {
  if (!["platform_admin", "platform_finance"].includes(req.adminUser?.role)) {
    return res.status(403).json({ error: "Insufficient permissions." });
  }
  const { name, monthly_price, annual_price, description, features, badge, is_trial, visible_countries, is_active } = req.body;
  if (!validPlanPricing(req.body)) return res.status(400).json({ error: "Use a plan name and valid, non-negative prices." });
  if (!name?.trim()) return res.status(400).json({ error: "name is required" });
  const jobLimit = parseJobLimit(req.body.monthly_job_limit);
  if (!jobLimit.ok) return res.status(400).json({ error: JOB_LIMIT_ERROR });

  const plan_key = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

  const existing = await db.select({ id: planCatalogTable.id }).from(planCatalogTable)
    .where(eq(planCatalogTable.plan_key, plan_key)).limit(1);
  if (existing.length > 0) return res.status(409).json({ error: `A plan with key "${plan_key}" already exists. Use a different name.` });

  const [{ maxOrder }] = await db.select({ maxOrder: sql<number>`COALESCE(MAX(sort_order), 0)` }).from(planCatalogTable);

  const [plan] = await db.insert(planCatalogTable).values({
    plan_key,
    name: name.trim(),
    monthly_price: monthly_price != null && monthly_price !== "" ? String(monthly_price) : null,
    annual_price:  annual_price  != null && annual_price  !== "" ? String(annual_price)  : null,
    description:   description ?? "",
    features:      Array.isArray(features) ? features : [],
    badge:         badge || null,
    is_trial:      Boolean(is_trial),
    visible_countries: Array.isArray(visible_countries) ? visible_countries : [],
    is_active:     is_active !== false,
    monthly_job_limit: jobLimit.value ?? null,
    sort_order:    Number(maxOrder) + 1,
  }).returning();

  pricingReadCache.clear();
  return res.status(201).json({ plan: { ...plan, features: plan.features as string[] } });
});

/* ─── GET /admin/plans — list all plans ─────────────────────────────── */
router.get("/admin/plans", requirePlatformAdmin, async (_req, res) => {
  const [plans, tenantCounts] = await Promise.all([db
    .select()
    .from(planCatalogTable)
    .orderBy(asc(planCatalogTable.sort_order)), db
    .select({ plan: tenantsTable.plan, cnt: count() })
    .from(tenantsTable)
    .where(isNull(tenantsTable.deleted_at))
    .groupBy(tenantsTable.plan)]);

  const countMap: Record<string, number> = {};
  for (const r of tenantCounts) countMap[r.plan] = Number(r.cnt);

  return res.json({
    plans: plans.map((p) => ({
      ...p,
      features: p.features as string[],
      tenants: countMap[p.plan_key] ?? 0,
    })),
  });
});

/**
 * POST /admin/plans/reorder — atomic batch sort_order update
 * Body: { ids: string[] }   (the desired left→right / top→bottom plan order)
 * Persists sort_order = (index + 1) for every id in a single transaction so
 * concurrent re-orders cannot interleave into inconsistent state.
 */
router.post("/admin/plans/reorder", requirePlatformAdmin, async (req: any, res) => {
  if (!["platform_admin", "platform_finance"].includes(req.adminUser?.role)) {
    return res.status(403).json({ error: "Insufficient permissions." });
  }
  const { ids } = req.body as { ids?: unknown };
  if (!Array.isArray(ids) || ids.length === 0 || !ids.every((v) => typeof v === "string")) {
    return res.status(400).json({ error: "Body.ids must be a non-empty array of plan ids." });
  }

  await db.transaction(async (tx) => {
    for (let i = 0; i < ids.length; i++) {
      await tx
        .update(planCatalogTable)
        .set({ sort_order: i + 1, updated_at: new Date() })
        .where(eq(planCatalogTable.id, ids[i] as string));
    }
  });

  pricingReadCache.clear();
  return res.json({ ok: true });
});

router.put("/admin/plans/:id", requirePlatformAdmin, async (req: any, res) => {
  if (!["platform_admin", "platform_finance"].includes(req.adminUser?.role)) {
    return res.status(403).json({ error: "Insufficient permissions." });
  }
  const { name, monthly_price, annual_price, description, features, badge, sort_order, is_active, is_trial, visible_countries } = req.body;
  if (!validPlanPricing(req.body)) return res.status(400).json({ error: "Use a plan name and valid, non-negative prices." });
  const jobLimit = parseJobLimit(req.body.monthly_job_limit);
  if (!jobLimit.ok) return res.status(400).json({ error: JOB_LIMIT_ERROR });

  const [updated] = await db
    .update(planCatalogTable)
    .set({
      ...(name              !== undefined && { name }),
      ...(monthly_price     !== undefined && { monthly_price: monthly_price === null ? null : String(monthly_price) }),
      ...(annual_price      !== undefined && { annual_price: annual_price === null ? null : String(annual_price) }),
      ...(description       !== undefined && { description }),
      ...(features          !== undefined && { features }),
      ...(badge             !== undefined && { badge: badge || null }),
      ...(sort_order        !== undefined && { sort_order: Number(sort_order) }),
      ...(is_active         !== undefined && { is_active: Boolean(is_active) }),
      ...(is_trial          !== undefined && { is_trial: Boolean(is_trial) }),
      ...(visible_countries !== undefined && { visible_countries: Array.isArray(visible_countries) ? visible_countries : [] }),
      ...(jobLimit.value    !== undefined && { monthly_job_limit: jobLimit.value }),
      updated_at: new Date(),
    })
    .where(eq(planCatalogTable.id, req.params.id))
    .returning();

  if (!updated) return res.status(404).json({ error: "Plan not found" });
  pricingReadCache.clear();
  return res.json({ plan: { ...updated, features: updated.features as string[] } });
});

// ─── Analytics (PostHog proxy) ───────────────────────────────────────────────
import analyticsRouter from "./adminAnalytics.js";
router.use("/", analyticsRouter);

export default router;
