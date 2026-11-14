import { Router } from "express";
import { eq, ne, and, isNull, desc, count } from "drizzle-orm";
import { scryptSync, randomBytes } from "crypto";
import {
  db, tenantsTable, usersTable, userInvitesTable,
} from "@workspace/db";
import { getCachedTenantBySlug, invalidateUser } from "../lib/authCache.js";
import { sendEmail, teamInviteEmailHtml } from "../services/email.js";
import { invitationPassword } from "../lib/invitationPassword.js";
import type { AuthRequest } from "../middleware/requireTenant.js";
import type { Response } from "express";

const router = Router();

async function resolveTenant(slug: string) {
  return getCachedTenantBySlug(slug);
}

// parts_manager / receptionist retired: existing members keep working, but new
// invites/role changes can no longer use them.
const TENANT_ROLES = [
  "owner", "admin", "service_advisor", "technician", "cashier",
] as const;

type TenantRole = (typeof TENANT_ROLES)[number];

/**
 * Asserts that the authenticated user has manager-level access (owner or admin).
 * Returns true if allowed, false if a 403 response was already sent.
 */
function assertManager(req: AuthRequest, res: Response): boolean {
  const role = req.user?.role;
  if (role !== "owner" && role !== "admin") {
    res.status(403).json({ error: "Manager access required." });
    return false;
  }
  return true;
}

/* ── GET /team ──────────────────────────────────────────────────────────── */
router.get("/", async (req: AuthRequest, res) => {
  if (!assertManager(req, res)) return;
  try {
    const slug = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const [members, invites, [stats]] = await Promise.all([
      db
        .select({
          id:            usersTable.id,
          name:          usersTable.name,
          email:         usersTable.email,
          role:          usersTable.role,
          is_active:     usersTable.is_active,
          avatar_url:    usersTable.avatar_url,
          phone:         usersTable.phone,
          last_login_at: usersTable.last_login_at,
          created_at:    usersTable.created_at,
        })
        .from(usersTable)
        .where(and(eq(usersTable.tenant_id, tenant.id), isNull(usersTable.deleted_at)))
        .orderBy(desc(usersTable.created_at)),

      db
        .select({
          id:         userInvitesTable.id,
          email:      userInvitesTable.email,
          role:       userInvitesTable.role,
          status:     userInvitesTable.status,
          expires_at: userInvitesTable.expires_at,
          created_at: userInvitesTable.created_at,
        })
        .from(userInvitesTable)
        .where(and(
          eq(userInvitesTable.tenant_id, tenant.id),
          eq(userInvitesTable.status, "pending"),
        ))
        .orderBy(desc(userInvitesTable.created_at)),

      db
        .select({ total: count() })
        .from(usersTable)
        .where(and(eq(usersTable.tenant_id, tenant.id), isNull(usersTable.deleted_at))),
    ]);

    const active    = members.filter((m) => m.is_active).length;
    const suspended = members.filter((m) => !m.is_active).length;

    return res.json({
      members,
      invites,
      stats: {
        total:          stats.total,
        active,
        suspended,
        pending_invites: invites.length,
      },
    });
  } catch (err) {
    console.error("GET /team", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ── POST /team/invite ──────────────────────────────────────────────────── */
router.post("/invite", async (req: AuthRequest, res) => {
  if (!assertManager(req, res)) return;
  try {
    const slug = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const { email, role, name, invitedBy } = req.body as {
      email?: string;
      role?: string;
      name?: string;
      invitedBy?: string;
    };

    if (!email || !role) {
      return res.status(400).json({ error: "email and role are required" });
    }

    if (!TENANT_ROLES.includes(role as TenantRole)) {
      return res.status(400).json({ error: "Invalid role" });
    }

    // Only owners can invite other admins or owners
    if ((role === "owner" || role === "admin") && req.user?.role !== "owner") {
      return res.status(403).json({ error: "Only the owner can invite admins." });
    }

    const existing = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(and(
        eq(usersTable.email, email.toLowerCase().trim()),
        eq(usersTable.tenant_id, tenant.id),
        isNull(usersTable.deleted_at),
      ))
      .limit(1);

    if (existing.length > 0) {
      return res.status(409).json({ error: "A user with this email already exists in this workshop" });
    }

    // Emails are globally unique across the platform. If the address belongs
    // to an account in ANOTHER tenant (active or soft-deleted), refuse the
    // invite instead of touching that record — reassigning it would hijack
    // the account across tenant boundaries.
    const foreign = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(and(
        eq(usersTable.email, email.toLowerCase().trim()),
        ne(usersTable.tenant_id, tenant.id),
      ))
      .limit(1);

    if (foreign.length > 0) {
      return res.status(409).json({ error: "This email is already associated with another account" });
    }

    const pendingInvite = await db
      .select({ id: userInvitesTable.id })
      .from(userInvitesTable)
      .where(and(
        eq(userInvitesTable.email, email.toLowerCase().trim()),
        eq(userInvitesTable.tenant_id, tenant.id),
        eq(userInvitesTable.status, "pending"),
      ))
      .limit(1);

    if (pendingInvite.length > 0) {
      return res.status(409).json({ error: "A pending invite already exists for this email" });
    }

    // Validate testing configuration before creating any invitation records.
    const tempPw = name ? invitationPassword() : null;
    const tokenHash = randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const [invite] = await db
      .insert(userInvitesTable)
      .values({
        tenant_id:  tenant.id,
        email:      email.toLowerCase().trim(),
        role:       role as TenantRole,
        token_hash: tokenHash,
        invited_by: invitedBy ?? null,
        expires_at: expiresAt,
        status:     "pending",
      })
      .returning();

    if (name && tempPw) {
      const salt = randomBytes(16).toString("hex");
      const hash = scryptSync(tempPw, salt, 64).toString("hex");
      const normalizedEmail = email.toLowerCase().trim();

      // Only reactivate soft-deleted users that belong to THIS tenant.
      // A global lookup here would let an admin hijack accounts from other
      // tenants by "inviting" their email address.
      const [softDeleted] = await db
        .select({ id: usersTable.id })
        .from(usersTable)
        .where(and(
          eq(usersTable.email, normalizedEmail),
          eq(usersTable.tenant_id, tenant.id),
        ))
        .limit(1);

      if (softDeleted) {
        await db
          .update(usersTable)
          .set({
            tenant_id:     tenant.id,
            name:          name.trim(),
            role:          role as TenantRole,
            password_hash: `${salt}:${hash}`,
            is_active:     true,
            deleted_at:    null,
            created_by:    invitedBy ?? null,
          })
          .where(eq(usersTable.id, softDeleted.id));
        invalidateUser(softDeleted.id);
      } else {
        await db.insert(usersTable).values({
          tenant_id:     tenant.id,
          email:         normalizedEmail,
          name:          name.trim(),
          role:          role as TenantRole,
          password_hash: `${salt}:${hash}`,
          is_active:     true,
          created_by:    invitedBy ?? null,
        });
      }
    }

    const host = (req.headers["x-forwarded-host"] as string) ?? req.headers.host ?? "www.ceeda.me";
    const proto = (req.headers["x-forwarded-proto"] as string) ?? "https";
    const loginUrl = `${proto}://${host}/auth?tenant=${encodeURIComponent(tenant.slug)}`;

    const emailResult = await sendEmail({
      to: email.toLowerCase().trim(),
      subject: `You've been invited to ${tenant.name}`,
      html: teamInviteEmailHtml({
        shopName: tenant.name,
        userName: name?.trim() || email.split("@")[0],
        role,
        email: email.toLowerCase().trim(),
        tempPassword: tempPw ?? undefined,
        loginUrl,
      }),
      tenantId: tenant.id,
      shopName: tenant.name,
    });

    return res.status(201).json({
      invite,
      inviteUrl: `/accept-invite?token=${tokenHash}`,
      emailSent: emailResult.success,
      emailReason: emailResult.success ? undefined : (emailResult as any).reason,
    });
  } catch (err) {
    console.error("POST /team/invite", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ── PATCH /team/:userId/role ───────────────────────────────────────────── */
router.patch("/:userId/role", async (req: AuthRequest, res) => {
  if (!assertManager(req, res)) return;
  try {
    const slug = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const { role } = req.body as { role?: string };
    if (!role || !TENANT_ROLES.includes(role as TenantRole)) {
      return res.status(400).json({ error: "Invalid role" });
    }

    // Only owners can assign owner or admin roles
    if ((role === "owner" || role === "admin") && req.user?.role !== "owner") {
      return res.status(403).json({ error: "Only the owner can assign admin roles." });
    }

    const [user] = await db
      .select({ id: usersTable.id, role: usersTable.role })
      .from(usersTable)
      .where(and(
        eq(usersTable.id, req.params.userId),
        eq(usersTable.tenant_id, tenant.id),
        isNull(usersTable.deleted_at),
      ))
      .limit(1);

    if (!user) return res.status(404).json({ error: "User not found" });
    if (user.role === "owner") {
      return res.status(403).json({ error: "Cannot change the owner's role" });
    }

    const [updated] = await db
      .update(usersTable)
      .set({ role: role as TenantRole, updated_at: new Date() })
      .where(and(
        eq(usersTable.id, req.params.userId),
        eq(usersTable.tenant_id, tenant.id),
      ))
      .returning({ id: usersTable.id, role: usersTable.role });

    invalidateUser(req.params.userId, tenant.id);

    return res.json({ user: updated });
  } catch (err) {
    console.error("PATCH /team/:userId/role", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ── PATCH /team/:userId/status ─────────────────────────────────────────── */
router.patch("/:userId/status", async (req: AuthRequest, res) => {
  if (!assertManager(req, res)) return;
  try {
    const slug = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const { is_active } = req.body as { is_active?: boolean };
    if (typeof is_active !== "boolean") {
      return res.status(400).json({ error: "is_active (boolean) is required" });
    }

    const [user] = await db
      .select({ id: usersTable.id, role: usersTable.role })
      .from(usersTable)
      .where(and(
        eq(usersTable.id, req.params.userId),
        eq(usersTable.tenant_id, tenant.id),
        isNull(usersTable.deleted_at),
      ))
      .limit(1);

    if (!user) return res.status(404).json({ error: "User not found" });
    if (user.role === "owner" && !is_active) {
      return res.status(403).json({ error: "Cannot suspend the account owner" });
    }

    // Admins cannot suspend other admins — only owners can
    if (user.role === "admin" && req.user?.role !== "owner") {
      return res.status(403).json({ error: "Only the owner can change an admin's status." });
    }

    const [updated] = await db
      .update(usersTable)
      .set({ is_active, updated_at: new Date() })
      .where(eq(usersTable.id, req.params.userId))
      .returning({ id: usersTable.id, is_active: usersTable.is_active });

    invalidateUser(req.params.userId, tenant.id);

    return res.json({ user: updated });
  } catch (err) {
    console.error("PATCH /team/:userId/status", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ── DELETE /team/:userId ────────────────────────────────────────────────── */
router.delete("/:userId", async (req: AuthRequest, res) => {
  if (!assertManager(req, res)) return;
  try {
    const slug = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const [user] = await db
      .select({ id: usersTable.id, role: usersTable.role })
      .from(usersTable)
      .where(and(
        eq(usersTable.id, req.params.userId),
        eq(usersTable.tenant_id, tenant.id),
        isNull(usersTable.deleted_at),
      ))
      .limit(1);

    if (!user) return res.status(404).json({ error: "User not found" });
    if (user.role === "owner") {
      return res.status(403).json({ error: "Cannot remove the account owner" });
    }

    // Admins cannot remove other admins — only owners can
    if (user.role === "admin" && req.user?.role !== "owner") {
      return res.status(403).json({ error: "Only the owner can remove an admin." });
    }

    await db
      .update(usersTable)
      .set({ deleted_at: new Date(), updated_at: new Date() })
      .where(and(
        eq(usersTable.id, req.params.userId),
        eq(usersTable.tenant_id, tenant.id),
      ));

    invalidateUser(req.params.userId, tenant.id);

    return res.json({ ok: true });
  } catch (err) {
    console.error("DELETE /team/:userId", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

/* ── DELETE /team/invites/:inviteId ──────────────────────────────────────── */
router.delete("/invites/:inviteId", async (req: AuthRequest, res) => {
  if (!assertManager(req, res)) return;
  try {
    const slug = (req.query.tenant as string) ?? "demo-workshop";
    const tenant = await resolveTenant(slug);
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    await db
      .update(userInvitesTable)
      .set({ status: "cancelled" })
      .where(and(
        eq(userInvitesTable.id, req.params.inviteId),
        eq(userInvitesTable.tenant_id, tenant.id),
      ));

    return res.json({ ok: true });
  } catch (err) {
    console.error("DELETE /team/invites/:inviteId", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
