import { Router } from "express";
import { eq, and, ilike, or, isNull, desc, count, sql, inArray } from "drizzle-orm";
import {
  db, tenantsTable, usersTable,
  supportTicketsTable, supportTicketMessagesTable,
} from "@workspace/db";
import type { AuthRequest } from "../middleware/requireTenant.js";
import { queueSlackAlert, drainSlackAlerts } from "../services/slackAlerts.js";

const router = Router();

const REF_OFFSET = 1000;

/* ─── helpers ────────────────────────────────────────────────────────────── */

/**
 * Admin requests reach this router only after the admin router's global
 * guard (routes/admin.ts) has already verified the HttpOnly admin_session
 * cookie and attached the platform-staff user to req.adminUser.
 * Never trust client-supplied headers for admin identity.
 */
function requirePlatformAdmin(req: any, res: any, next: any) {
  if (!req.adminUser?.id) {
    return res.status(401).json({ error: "Not authenticated." });
  }
  next();
}

function adminCanWrite(role: string | undefined) {
  return role === "platform_admin" || role === "platform_support";
}

/* ─────────────────────────────────────────────────────────────────────────
   POST /support/tickets   — tenant user opens a case
   Requires: tenant middleware (x-session-token + ?tenant=<slug>)
   Body: { subject, description, priority?, category? }
───────────────────────────────────────────────────────────────────────── */
router.post("/support/tickets", async (req: AuthRequest, res) => {
  const tenant = req.tenant!;
  const tenantUser = req.user!;

  const {
    subject, description,
    priority = "medium", category = "general",
  } = req.body ?? {};

  if (!subject || typeof subject !== "string" || subject.trim().length < 4) {
    return res.status(400).json({ error: "Subject must be at least 4 characters." });
  }
  if (!description || typeof description !== "string" || description.trim().length < 10) {
    return res.status(400).json({ error: "Please describe your issue in at least 10 characters." });
  }
  const validPriorities = ["low", "medium", "high", "urgent"];
  const validCategories = ["general", "billing", "technical", "feature_request", "bug", "account"];
  if (!validPriorities.includes(priority)) {
    return res.status(400).json({ error: "Invalid priority." });
  }
  if (!validCategories.includes(category)) {
    return res.status(400).json({ error: "Invalid category." });
  }

  // Atomic create: insert with placeholder ref, patch ref to TK-{seq+offset},
  // and seed the thread with the original message — all in one transaction.
  const created = await db.transaction(async (tx) => {
    const tempRef = `tmp-${Math.random().toString(36).slice(2, 12)}`;
    const [inserted] = await tx
      .insert(supportTicketsTable)
      .values({
        ref: tempRef,
        tenant_id: tenant.id,
        created_by_id: tenantUser.id,
        contact_name: tenantUser.name,
        contact_email: tenantUser.email,
        subject: subject.trim(),
        description: description.trim(),
        priority,
        category,
      })
      .returning();

    const finalRef = `TK-${REF_OFFSET + inserted.seq}`;
    const [withRef] = await tx
      .update(supportTicketsTable)
      .set({ ref: finalRef, updated_at: new Date() })
      .where(eq(supportTicketsTable.id, inserted.id))
      .returning();

    await tx.insert(supportTicketMessagesTable).values({
      ticket_id: inserted.id,
      author_id: tenantUser.id,
      author_type: "tenant",
      author_name: tenantUser.name,
      body: description.trim(),
    });

    await queueSlackAlert("support", `support:${withRef.id}`, {
      title: "CEEDA production — New support case", occurredAt: withRef.created_at.toISOString(),
      path: `/${tenant.slug}/settings/support`,
      fields: {
        Workshop: tenant.name, "Workshop ID": tenant.id, Customer: tenantUser.name, Email: tenantUser.email,
        Case: finalRef, Subject: subject.trim(), Priority: priority, Category: category, Status: withRef.status,
      },
    }, tx);
    return withRef;
  });

  await drainSlackAlerts();
  return res.status(201).json({
    ticket: {
      id: created.id,
      ref: created.ref,
      subject: created.subject,
      status: created.status,
      created_at: created.created_at,
    },
  });
});

/* ─────────────────────────────────────────────────────────────────────────
   GET /support/tickets   — list this workshop's tickets (tenant-scoped)
   Requires: tenant middleware (x-session-token + ?tenant=<slug>)
   Query: status?
───────────────────────────────────────────────────────────────────────── */
router.get("/support/tickets", async (req: AuthRequest, res) => {
  const tenant = req.tenant!;
  const status = (req.query.status as string | undefined) ?? "";

  const validStatuses = ["all", "open", "in_progress", "waiting_on_customer", "resolved", "closed"];
  if (status && !validStatuses.includes(status)) {
    return res.status(400).json({ error: "Invalid status." });
  }

  const conditions: any[] = [eq(supportTicketsTable.tenant_id, tenant.id)];
  if (status && status !== "all") {
    conditions.push(eq(supportTicketsTable.status, status as any));
  }

  // For each ticket, surface the latest message (snippet + author_type) and
  // an `unread` flag = there's a platform reply newer than tenant_last_read_at.
  const lastMsgSubq = db
    .select({
      ticket_id: supportTicketMessagesTable.ticket_id,
      created_at: sql`max(${supportTicketMessagesTable.created_at})`.as("last_at"),
    })
    .from(supportTicketMessagesTable)
    .groupBy(supportTicketMessagesTable.ticket_id)
    .as("last_msg");

  const rows = await db
    .select({
      id:              supportTicketsTable.id,
      ref:             supportTicketsTable.ref,
      subject:         supportTicketsTable.subject,
      status:          supportTicketsTable.status,
      priority:        supportTicketsTable.priority,
      category:        supportTicketsTable.category,
      reply_count:     supportTicketsTable.reply_count,
      created_at:      supportTicketsTable.created_at,
      updated_at:      supportTicketsTable.updated_at,
      tenant_last_read_at: supportTicketsTable.tenant_last_read_at,
      last_message_at: lastMsgSubq.created_at,
    })
    .from(supportTicketsTable)
    .leftJoin(lastMsgSubq, eq(lastMsgSubq.ticket_id, supportTicketsTable.id))
    .where(and(...conditions))
    .orderBy(desc(supportTicketsTable.updated_at));

  // Compute unread flag per ticket: any platform message after tenant_last_read_at.
  const ids = rows.map((r) => r.id);
  let unreadIds = new Set<string>();
  if (ids.length > 0) {
    const unread = await db
      .select({ ticket_id: supportTicketMessagesTable.ticket_id })
      .from(supportTicketMessagesTable)
      .innerJoin(
        supportTicketsTable,
        eq(supportTicketsTable.id, supportTicketMessagesTable.ticket_id),
      )
      .where(and(
        eq(supportTicketMessagesTable.author_type, "platform"),
        inArray(supportTicketMessagesTable.ticket_id, ids),
        or(
          isNull(supportTicketsTable.tenant_last_read_at),
          sql`${supportTicketMessagesTable.created_at} > ${supportTicketsTable.tenant_last_read_at}`,
        )!,
      ));
    unreadIds = new Set(unread.map((u) => u.ticket_id));
  }

  return res.json({
    tickets: rows.map((r) => ({ ...r, unread: unreadIds.has(r.id) })),
    unread_total: unreadIds.size,
  });
});

/* ─────────────────────────────────────────────────────────────────────────
   GET /support/notifications   — unread platform-reply count (tenant-scoped)
   Used by the tenant top-bar bell. Requires: tenant middleware.
───────────────────────────────────────────────────────────────────────── */
router.get("/support/notifications", async (req: AuthRequest, res) => {
  const tenant = req.tenant!;
  const [row] = await db
    .select({ cnt: sql<number>`count(distinct ${supportTicketsTable.id})` })
    .from(supportTicketsTable)
    .innerJoin(
      supportTicketMessagesTable,
      eq(supportTicketMessagesTable.ticket_id, supportTicketsTable.id),
    )
    .where(and(
      eq(supportTicketsTable.tenant_id, tenant.id),
      eq(supportTicketMessagesTable.author_type, "platform"),
      or(
        isNull(supportTicketsTable.tenant_last_read_at),
        sql`${supportTicketMessagesTable.created_at} > ${supportTicketsTable.tenant_last_read_at}`,
      )!,
    ));
  return res.json({ unread: Number(row?.cnt ?? 0) });
});

/* ─────────────────────────────────────────────────────────────────────────
   GET /support/tickets/:id   — single ticket + thread (tenant-scoped)
   Marks tenant_last_read_at = now.
   Requires: tenant middleware (x-session-token + ?tenant=<slug>)
───────────────────────────────────────────────────────────────────────── */
router.get("/support/tickets/:id", async (req: AuthRequest, res) => {
  const { id } = req.params;
  const tenant = req.tenant!;

  const [ticket] = await db
    .select({
      id:              supportTicketsTable.id,
      ref:             supportTicketsTable.ref,
      subject:         supportTicketsTable.subject,
      description:     supportTicketsTable.description,
      status:          supportTicketsTable.status,
      priority:        supportTicketsTable.priority,
      category:        supportTicketsTable.category,
      reply_count:     supportTicketsTable.reply_count,
      resolved_at:     supportTicketsTable.resolved_at,
      created_at:      supportTicketsTable.created_at,
      updated_at:      supportTicketsTable.updated_at,
      tenant_id:       supportTicketsTable.tenant_id,
    })
    .from(supportTicketsTable)
    .where(eq(supportTicketsTable.id, id))
    .limit(1);

  if (!ticket) return res.status(404).json({ error: "Ticket not found." });
  // IDOR guard — tenant can only see its own tickets.
  if (ticket.tenant_id !== tenant.id) {
    return res.status(404).json({ error: "Ticket not found." });
  }

  const messages = await db
    .select({
      id: supportTicketMessagesTable.id,
      author_type: supportTicketMessagesTable.author_type,
      author_name: supportTicketMessagesTable.author_name,
      body: supportTicketMessagesTable.body,
      created_at: supportTicketMessagesTable.created_at,
    })
    .from(supportTicketMessagesTable)
    .where(eq(supportTicketMessagesTable.ticket_id, id))
    .orderBy(supportTicketMessagesTable.created_at);

  // Mark thread as read for this tenant — but only up to the timestamp of the
  // last message we actually returned. This prevents clearing unread for a
  // platform reply inserted between the fetch above and this update.
  // NOTE: set the marker via SQL (not a JS Date) — JS Dates only carry
  // millisecond precision while Postgres timestamps have microseconds, so a
  // round-tripped value would compare as *earlier* than the message it came
  // from and the unread flag would never clear.
  const lastReturnedId = messages.length > 0 ? messages[messages.length - 1].id : null;
  await db
    .update(supportTicketsTable)
    .set({
      tenant_last_read_at: lastReturnedId
        ? sql`(select created_at from ${supportTicketMessagesTable} where id = ${lastReturnedId})`
        : sql`${supportTicketsTable.created_at}`,
    })
    .where(eq(supportTicketsTable.id, id));

  return res.json({ ticket, messages });
});

/* ─────────────────────────────────────────────────────────────────────────
   POST /support/tickets/:id/messages   — tenant replies in their own thread
   Requires: tenant middleware (x-session-token + ?tenant=<slug>)
   Body: { body }
───────────────────────────────────────────────────────────────────────── */
router.post("/support/tickets/:id/messages", async (req: AuthRequest, res) => {
  const { id } = req.params;
  const tenant = req.tenant!;
  const tenantUser = req.user!;
  const { body } = req.body ?? {};

  if (!body || typeof body !== "string" || body.trim().length === 0) {
    return res.status(400).json({ error: "Message body is required." });
  }

  const [ticket] = await db
    .select({ id: supportTicketsTable.id, tenant_id: supportTicketsTable.tenant_id, status: supportTicketsTable.status })
    .from(supportTicketsTable)
    .where(eq(supportTicketsTable.id, id))
    .limit(1);
  if (!ticket || ticket.tenant_id !== tenant.id) {
    return res.status(404).json({ error: "Ticket not found." });
  }
  if (ticket.status === "closed") {
    return res.status(409).json({ error: "This ticket is closed. Please open a new one." });
  }

  await db.transaction(async (tx) => {
    await tx.insert(supportTicketMessagesTable).values({
      ticket_id: id,
      author_id: tenantUser.id,
      author_type: "tenant",
      author_name: tenantUser.name,
      body: body.trim(),
    });

    await tx
      .update(supportTicketsTable)
      .set({
        reply_count: sql`${supportTicketsTable.reply_count} + 1`,
        updated_at: new Date(),
        tenant_last_read_at: new Date(),
        // Tenant replied → bump back to in_progress so admin sees it as
        // needing attention (out of "waiting_on_customer").
        status: sql`CASE WHEN ${supportTicketsTable.status} = 'waiting_on_customer' THEN 'in_progress'::support_ticket_status WHEN ${supportTicketsTable.status} = 'resolved' THEN 'in_progress'::support_ticket_status ELSE ${supportTicketsTable.status} END`,
      })
      .where(eq(supportTicketsTable.id, id));
  });

  return res.status(201).json({ ok: true });
});

/* ─────────────────────────────────────────────────────────────────────────
   GET /admin/support/tickets   — paginated listing for platform support
   Query: status, priority, search, page, limit
───────────────────────────────────────────────────────────────────────── */
router.get("/admin/support/tickets", requirePlatformAdmin, async (req, res) => {
  const status   = (req.query.status   as string | undefined)?.trim() ?? "";
  const priority = (req.query.priority as string | undefined)?.trim() ?? "";
  const search   = (req.query.search   as string | undefined)?.trim() ?? "";
  const page     = Math.max(1, parseInt((req.query.page as string) ?? "1", 10));
  const limit    = Math.min(100, Math.max(1, parseInt((req.query.limit as string) ?? "50", 10)));
  const offset   = (page - 1) * limit;

  const conditions: any[] = [];
  if (status   && status   !== "all") conditions.push(eq(supportTicketsTable.status,   status as any));
  if (priority && priority !== "all") conditions.push(eq(supportTicketsTable.priority, priority as any));
  if (search) {
    conditions.push(
      or(
        ilike(supportTicketsTable.subject, `%${search}%`),
        ilike(supportTicketsTable.ref,     `%${search}%`),
        ilike(supportTicketsTable.contact_email, `%${search}%`),
        ilike(tenantsTable.name, `%${search}%`),
      )!,
    );
  }
  const where = conditions.length ? and(...conditions) : undefined;

  const [rows, [{ total }], summary] = await Promise.all([
    db
      .select({
        id:              supportTicketsTable.id,
        ref:             supportTicketsTable.ref,
        subject:         supportTicketsTable.subject,
        status:          supportTicketsTable.status,
        priority:        supportTicketsTable.priority,
        category:        supportTicketsTable.category,
        contact_name:    supportTicketsTable.contact_name,
        contact_email:   supportTicketsTable.contact_email,
        reply_count:     supportTicketsTable.reply_count,
        acknowledged_at: supportTicketsTable.acknowledged_at,
        created_at:      supportTicketsTable.created_at,
        tenant_id:       supportTicketsTable.tenant_id,
        tenant_name:     tenantsTable.name,
        tenant_slug:     tenantsTable.slug,
      })
      .from(supportTicketsTable)
      .leftJoin(tenantsTable, eq(tenantsTable.id, supportTicketsTable.tenant_id))
      .where(where as any)
      .orderBy(desc(supportTicketsTable.created_at))
      .limit(limit)
      .offset(offset),

    db.select({ total: count() })
      .from(supportTicketsTable)
      .leftJoin(tenantsTable, eq(tenantsTable.id, supportTicketsTable.tenant_id))
      .where(where as any),

    db.select({ status: supportTicketsTable.status, cnt: count() })
      .from(supportTicketsTable)
      .groupBy(supportTicketsTable.status),
  ]);

  const counts = Object.fromEntries(summary.map((s) => [s.status, Number(s.cnt)]));

  return res.json({
    tickets: rows,
    total: Number(total),
    page,
    limit,
    counts: {
      open:                Number(counts.open ?? 0),
      in_progress:         Number(counts.in_progress ?? 0),
      waiting_on_customer: Number(counts.waiting_on_customer ?? 0),
      resolved:            Number(counts.resolved ?? 0),
      closed:              Number(counts.closed ?? 0),
    },
  });
});

/* ─────────────────────────────────────────────────────────────────────────
   GET /admin/support/tickets/:id   — single ticket + thread
───────────────────────────────────────────────────────────────────────── */
router.get("/admin/support/tickets/:id", requirePlatformAdmin, async (req: any, res) => {
  const { id } = req.params;
  const [ticket] = await db
    .select({
      id:              supportTicketsTable.id,
      ref:             supportTicketsTable.ref,
      subject:         supportTicketsTable.subject,
      description:     supportTicketsTable.description,
      status:          supportTicketsTable.status,
      priority:        supportTicketsTable.priority,
      category:        supportTicketsTable.category,
      contact_name:    supportTicketsTable.contact_name,
      contact_email:   supportTicketsTable.contact_email,
      reply_count:     supportTicketsTable.reply_count,
      acknowledged_at: supportTicketsTable.acknowledged_at,
      resolved_at:     supportTicketsTable.resolved_at,
      created_at:      supportTicketsTable.created_at,
      updated_at:      supportTicketsTable.updated_at,
      tenant_id:       supportTicketsTable.tenant_id,
      tenant_name:     tenantsTable.name,
      tenant_slug:     tenantsTable.slug,
    })
    .from(supportTicketsTable)
    .leftJoin(tenantsTable, eq(tenantsTable.id, supportTicketsTable.tenant_id))
    .where(eq(supportTicketsTable.id, id))
    .limit(1);

  if (!ticket) return res.status(404).json({ error: "Ticket not found." });

  // First admin to view it acknowledges (clears the dashboard "new" badge).
  // Conditional WHERE makes this idempotent under concurrent first-views.
  if (!ticket.acknowledged_at && adminCanWrite(req.adminUser?.role)) {
    const ackAt = new Date();
    await db
      .update(supportTicketsTable)
      .set({ acknowledged_at: ackAt })
      .where(and(
        eq(supportTicketsTable.id, id),
        isNull(supportTicketsTable.acknowledged_at),
      ));
    ticket.acknowledged_at = ackAt;
  }

  const messages = await db
    .select({
      id: supportTicketMessagesTable.id,
      author_type: supportTicketMessagesTable.author_type,
      author_name: supportTicketMessagesTable.author_name,
      body: supportTicketMessagesTable.body,
      created_at: supportTicketMessagesTable.created_at,
    })
    .from(supportTicketMessagesTable)
    .where(eq(supportTicketMessagesTable.ticket_id, id))
    .orderBy(supportTicketMessagesTable.created_at);

  return res.json({ ticket, messages });
});

/* ─────────────────────────────────────────────────────────────────────────
   POST /admin/support/tickets/:id/messages   — admin replies in the thread
───────────────────────────────────────────────────────────────────────── */
router.post("/admin/support/tickets/:id/messages", requirePlatformAdmin, async (req: any, res) => {
  if (!adminCanWrite(req.adminUser?.role)) {
    return res.status(403).json({ error: "Insufficient permissions." });
  }
  const { id } = req.params;
  const { body } = req.body ?? {};
  if (!body || typeof body !== "string" || body.trim().length === 0) {
    return res.status(400).json({ error: "Message body is required." });
  }

  const [ticket] = await db
    .select({ id: supportTicketsTable.id })
    .from(supportTicketsTable)
    .where(eq(supportTicketsTable.id, id))
    .limit(1);

  if (!ticket) return res.status(404).json({ error: "Ticket not found." });

  await db.transaction(async (tx) => {
    await tx.insert(supportTicketMessagesTable).values({
      ticket_id: id,
      author_id: req.adminUser.id,
      author_type: "platform",
      author_name: req.adminUser.name,
      body: body.trim(),
    });

    await tx
      .update(supportTicketsTable)
      .set({
        reply_count: sql`${supportTicketsTable.reply_count} + 1`,
        updated_at: new Date(),
        status: sql`CASE WHEN ${supportTicketsTable.status} = 'open' THEN 'in_progress'::support_ticket_status ELSE ${supportTicketsTable.status} END`,
      })
      .where(eq(supportTicketsTable.id, id));
  });

  return res.status(201).json({ ok: true });
});

/* ─────────────────────────────────────────────────────────────────────────
   GET /admin/support/notifications   — unread + status summary for top bar
───────────────────────────────────────────────────────────────────────── */
router.get("/admin/support/notifications", requirePlatformAdmin, async (_req, res) => {
  const rows = await db
    .select({ status: supportTicketsTable.status })
    .from(supportTicketsTable);

  let open = 0, in_progress = 0, waiting = 0;
  for (const r of rows) {
    if (r.status === "open")                  open++;
    if (r.status === "in_progress")           in_progress++;
    if (r.status === "waiting_on_customer")   waiting++;
  }
  return res.json({ open, in_progress, waiting, unread: open });
});

/* ─────────────────────────────────────────────────────────────────────────
   PATCH /admin/support/tickets/:id   — update ticket status/priority
───────────────────────────────────────────────────────────────────────── */
router.patch("/admin/support/tickets/:id", requirePlatformAdmin, async (req: any, res) => {
  if (!adminCanWrite(req.adminUser?.role)) {
    return res.status(403).json({ error: "Insufficient permissions." });
  }
  const { id } = req.params;
  const { status, priority, assigned_to_id } = req.body ?? {};

  const validStatuses = ["open", "in_progress", "waiting_on_customer", "resolved", "closed"];
  const validPriorities = ["low", "medium", "high", "urgent"];

  const updates: Record<string, any> = { updated_at: new Date() };
  if (status !== undefined) {
    if (!validStatuses.includes(status)) return res.status(400).json({ error: "Invalid status." });
    updates.status = status;
    if (status === "resolved") updates.resolved_at = new Date();
  }
  if (priority !== undefined) {
    if (!validPriorities.includes(priority)) return res.status(400).json({ error: "Invalid priority." });
    updates.priority = priority;
  }
  if (assigned_to_id !== undefined) {
    updates.assigned_to_id = assigned_to_id;
  }

  const [updated] = await db
    .update(supportTicketsTable)
    .set(updates)
    .where(eq(supportTicketsTable.id, id))
    .returning();

  if (!updated) return res.status(404).json({ error: "Ticket not found." });
  return res.json({ ticket: updated });
});

export default router;
