import { Router } from "express";
import { randomBytes } from "node:crypto";
import { and, eq, isNull, desc, sql } from "drizzle-orm";
import { z } from "zod";
import { db, usersTable, userInvitesTable, sessionsTable, tenantsTable, passwordResetTokensTable, emailVerificationTokensTable } from "@workspace/db";
import { invalidateUser, clearSessionCache } from "../lib/authCache.js";
import { sendEmail, teamInviteEmailHtml } from "../services/email.js";
import { createWorkshopInvite, invitationError, inviteHash } from "../services/workshopInvites.js";
import { authSiteUrl, workshopAuthPath } from "../lib/authLinks.js";
import type { AuthRequest } from "../middleware/requireTenant.js";
import { UpdateTeamMemberDetailsBody, UpdateTeamMemberDetailsResponse } from "@workspace/api-zod";

const router = Router();
const roles = z.enum(["owner", "admin", "service_advisor", "technician", "cashier"]);
router.use((req: AuthRequest, res, next) => {
  if (!req.user || !["owner", "admin"].includes(req.user.role)) {
    res.status(403).json({ error: "Manager access required." }); return;
  }
  next();
});
router.get("/", async (req: AuthRequest, res) => {
  const tenantId = req.tenant!.id;
  const [members, invitations] = await Promise.all([
    db.select({ id: usersTable.id, name: usersTable.name, email: usersTable.email, role: usersTable.role,
      is_active: usersTable.is_active, avatar_url: usersTable.avatar_url, phone: usersTable.phone,
      last_login_at: usersTable.last_login_at, last_active_at: usersTable.last_active_at,
      email_verified: usersTable.email_verified, password_change_required: usersTable.password_change_required,
      created_at: usersTable.created_at }).from(usersTable)
      .where(and(eq(usersTable.tenant_id, tenantId), isNull(usersTable.deleted_at))).orderBy(desc(usersTable.created_at)),
    db.select({ id: userInvitesTable.id, email: userInvitesTable.email, role: userInvitesTable.role,
      status: userInvitesTable.status, expires_at: userInvitesTable.expires_at, created_at: userInvitesTable.created_at })
      .from(userInvitesTable).where(and(eq(userInvitesTable.tenant_id, tenantId),
        sql`${userInvitesTable.status} IN ('pending','accepted')`)).orderBy(desc(userInvitesTable.created_at)),
  ]);
  const invited = new Set(invitations.map(i => i.email.toLowerCase()));
  const rows = members.map(({ password_change_required, ...member }) => ({
    ...member, status: !member.is_active ? "suspended" :
      password_change_required || (!member.last_login_at && invited.has(member.email.toLowerCase())) ? "pending" : "active",
  }));
  const emails = new Set(rows.map(m => m.email.toLowerCase()));
  const invites = invitations.filter(i => i.status === "pending" && !emails.has(i.email.toLowerCase()))
    .filter((i, n, all) => all.findIndex(other => other.email.toLowerCase() === i.email.toLowerCase()) === n);
  res.json({ members: rows, invites, stats: {
    total: rows.length + invites.length, active: rows.filter(m => m.status === "active").length,
    suspended: rows.filter(m => m.status === "suspended").length,
    pending_invites: rows.filter(m => m.status === "pending").length + invites.length,
  } });
});
router.post("/invite", async (req: AuthRequest, res) => {
  const input = z.object({ email: z.string().trim().toLowerCase().email().max(254),
    name: z.string().trim().min(1).max(150), role: roles }).parse(req.body);
  if (["owner", "admin"].includes(input.role) && req.user!.role !== "owner") {
    res.status(403).json({ error: "Only the owner can invite admins or owners." }); return;
  }
  const { invite, member, token } = await createWorkshopInvite({
    id: req.user!.id, role: req.user!.role, tenantId: req.tenant!.id,
  }, input);
  const inviteUrl = `${authSiteUrl()}${workshopAuthPath(req.tenant!.slug, "accept-invite")}?token=${token}`;
  const result = await sendEmail({ to: input.email, subject: `You've been invited to ${req.tenant!.name}`,
    html: teamInviteEmailHtml({ shopName: req.tenant!.name, userName: input.name, role: input.role,
      email: input.email, inviteUrl }), tenantId: req.tenant!.id, shopName: req.tenant!.name });
  res.status(201).json({ invite, member, emailSent: result.success,
    emailReason: result.success ? undefined : result.reason });
});

// Lock actor and target in a stable order: concurrent admin demotions cannot
// bypass the role check by validating an old role before a different write.
async function mutateMember(req: AuthRequest, action: "role" | "status" | "delete" | "details", input: any) {
  const id = z.string().uuid().parse(req.params.userId);
  if (id === req.user!.id) invitationError("Use your account settings to edit your own details. You cannot change your own role, suspend or remove yourself.", 403);
  const result = await db.transaction(async tx => {
    // Use the same tenant lock as invite creation so email edits cannot race an invitation.
    if (action === "details") await tx.select({ id: tenantsTable.id }).from(tenantsTable)
      .where(eq(tenantsTable.id, req.tenant!.id)).for("update");
    const rows = await tx.select().from(usersTable).where(and(eq(usersTable.tenant_id, req.tenant!.id),
      sql`${usersTable.id} IN (${req.user!.id}::uuid, ${id}::uuid)`, isNull(usersTable.deleted_at))).orderBy(usersTable.id).for("update");
    const actor = rows.find(u => u.id === req.user!.id), target = rows.find(u => u.id === id);
    if (!actor?.is_active || !["owner", "admin"].includes(actor.role)) invitationError("Manager access required.", 403);
    if (!target) invitationError("User not found.", 404);
    if (target.role === "owner") invitationError("The account owner is protected.", 403);
    if (actor.role !== "owner" && (target.role === "admin" || action === "role" && ["owner", "admin"].includes(input.role))) {
      invitationError("Only the owner can manage admin roles and accounts.", 403);
    }
    if (action === "details") {
      const now = new Date();
      const emailChanged = input.email !== target.email.toLowerCase();
      const phoneChanged = input.phone !== target.phone;
      let invitationToken: string | null = null;
      if (emailChanged) {
        const [claimed] = await tx.select({ id: usersTable.id }).from(usersTable).where(
          sql`lower(${usersTable.email}) = ${input.email} AND ${usersTable.id} <> ${id}::uuid`).limit(1);
        if (claimed) invitationError("This email is already associated with an account.", 409);
        // Old recovery links and OAuth identifiers must not grant access after an address change.
        await tx.update(passwordResetTokensTable).set({ used_at: now }).where(eq(passwordResetTokensTable.user_id, id));
        await tx.update(emailVerificationTokensTable).set({ used_at: now }).where(eq(emailVerificationTokensTable.user_id, id));
        await tx.update(sessionsTable).set({ expires_at: now }).where(eq(sessionsTable.user_id, id));
        await tx.update(userInvitesTable).set({ status: "cancelled" }).where(and(
          eq(userInvitesTable.tenant_id, req.tenant!.id),
          sql`lower(${userInvitesTable.email}) IN (${target.email.toLowerCase()}, ${input.email})`,
          eq(userInvitesTable.status, "pending")));
        if (target.password_change_required) {
          invitationToken = randomBytes(32).toString("hex");
          await tx.insert(userInvitesTable).values({
            tenant_id: req.tenant!.id, email: input.email, role: target.role,
            status: "pending", invited_by: actor.id, token_hash: inviteHash(invitationToken),
            expires_at: new Date(now.getTime() + 7 * 86400000),
          });
        }
      }
      await tx.update(usersTable).set({
        name: input.name, email: input.email, phone: input.phone, updated_at: now,
        ...(emailChanged ? { email_verified: false, google_id: null } : {}),
        ...(phoneChanged ? { phone_verified: false } : {}),
      }).where(and(eq(usersTable.id, id), eq(usersTable.tenant_id, req.tenant!.id)));
      return { emailChanged, invitationToken, role: target.role };
    }
    const values = action === "role" ? { role: input.role } :
      action === "status" ? { is_active: input.is_active } : { deleted_at: new Date() };
    await tx.update(usersTable).set({ ...values, updated_at: new Date() })
      .where(and(eq(usersTable.id, id), eq(usersTable.tenant_id, req.tenant!.id)));
    if (action === "role") {
      await tx.update(userInvitesTable).set({ role: input.role }).where(and(
        eq(userInvitesTable.tenant_id, req.tenant!.id), eq(userInvitesTable.email, target.email), eq(userInvitesTable.status, "pending")));
    }
    if (action === "delete") await tx.update(userInvitesTable).set({ status: "cancelled" }).where(and(
      eq(userInvitesTable.tenant_id, req.tenant!.id), eq(userInvitesTable.email, target.email), eq(userInvitesTable.status, "pending")));
    // Revoke sessions for every security-relevant change, not just cache entries.
    await tx.update(sessionsTable).set({ expires_at: new Date() }).where(eq(sessionsTable.user_id, id));
    return { emailChanged: false, invitationToken: null, role: target.role };
  });
  invalidateUser(id, req.tenant!.id); clearSessionCache();
  return result;
}
router.patch("/:userId/details", async (req: AuthRequest, res) => {
  const input = UpdateTeamMemberDetailsBody.strict().parse(req.body);
  input.name = input.name.trim();
  input.email = input.email.toLowerCase();
  input.phone = input.phone?.trim() || null;
  if (!input.name) invitationError("Enter the member's name.", 400);
  const result = await mutateMember(req, "details", input);
  let invitationEmailSent: boolean | undefined, invitationEmailReason: string | undefined;
  if (result.invitationToken) {
    const inviteUrl = `${authSiteUrl()}${workshopAuthPath(req.tenant!.slug, "accept-invite")}?token=${result.invitationToken}`;
    try {
      const delivery = await sendEmail({ to: input.email, subject: `Your updated invitation to ${req.tenant!.name}`,
        html: teamInviteEmailHtml({ shopName: req.tenant!.name, userName: input.name, role: result.role,
          email: input.email, inviteUrl }), tenantId: req.tenant!.id, shopName: req.tenant!.name });
      invitationEmailSent = delivery.success;
      if (!delivery.success) invitationEmailReason = delivery.reason;
    } catch {
      invitationEmailSent = false;
      invitationEmailReason = "The invitation could not be sent. The member can use Forgot password at the new email address.";
    }
  }
  res.json(UpdateTeamMemberDetailsResponse.parse({ ok: true, emailChanged: result.emailChanged,
    invitationEmailSent, invitationEmailReason }));
});
router.patch("/:userId/role", async (req: AuthRequest, res) => {
  const input = z.object({ role: roles }).parse(req.body);
  await mutateMember(req, "role", input); res.json({ ok: true });
});
router.patch("/:userId/status", async (req: AuthRequest, res) => {
  const input = z.object({ is_active: z.boolean() }).parse(req.body);
  await mutateMember(req, "status", input); res.json({ ok: true });
});
router.delete("/:userId", async (req: AuthRequest, res) => {
  await mutateMember(req, "delete", {}); res.json({ ok: true });
});
router.delete("/invites/:inviteId", async (req: AuthRequest, res) => {
  const id = z.string().uuid().parse(req.params.inviteId);
  await db.transaction(async tx => {
    const [invite] = await tx.select().from(userInvitesTable).where(and(eq(userInvitesTable.id, id),
      eq(userInvitesTable.tenant_id, req.tenant!.id))).for("update");
    if (!invite) invitationError("Invitation not found.", 404);
    if (req.user!.role !== "owner" && ["owner", "admin"].includes(invite.role)) invitationError("Only the owner can revoke this invitation.", 403);
    if (invite.status !== "pending") invitationError("This invitation is no longer pending.", 409);
    await tx.update(userInvitesTable).set({ status: "cancelled" }).where(eq(userInvitesTable.id, id));
    const [user] = await tx.select().from(usersTable).where(and(eq(usersTable.tenant_id, req.tenant!.id), eq(usersTable.email, invite.email))).for("update");
    if (user?.password_change_required) {
      await tx.update(usersTable).set({ is_active: false }).where(eq(usersTable.id, user.id));
      await tx.update(sessionsTable).set({ expires_at: new Date() }).where(eq(sessionsTable.user_id, user.id));
      invalidateUser(user.id, req.tenant!.id);
    }
  });
  clearSessionCache(); res.json({ ok: true });
});
router.use((error: any, req: AuthRequest, res: any, _next: any) => {
  if (error?.code === "23505" || error?.cause?.code === "23505") {
    res.status(409).json({ error: "This email is already associated with an account." }); return;
  }
  if (error instanceof z.ZodError) { res.status(400).json({ error: "Check the invitation or member details." }); return; }
  req.log?.error({ err: error }, "Team action failed");
  res.status(error.status ?? 500).json({ error: error.status ? error.message : "Unable to update the team. Please retry." });
});
export default router;
