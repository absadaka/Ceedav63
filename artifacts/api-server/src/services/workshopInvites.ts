import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db, usersTable, userInvitesTable, tenantsTable, sessionsTable } from "@workspace/db";
import { hashPassword } from "../lib/passwords.js";
import { clearSessionCache, invalidateUser } from "../lib/authCache.js";

export const inviteHash = (token: string) => `v2:${createHash("sha256").update(token).digest("hex")}`;
export function invitationError(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}
export async function createWorkshopInvite(actor: { id: string; tenantId: string; role: string }, input: { email: string; name: string; role: string }) {
  const token = randomBytes(32).toString("hex");
  const result = await db.transaction(async tx => {
    // Serialize invitation creation, including revoke/reinvite of the same email.
    await tx.select({ id: tenantsTable.id }).from(tenantsTable).where(eq(tenantsTable.id, actor.tenantId)).for("update");
    const [existing] = await tx.select().from(usersTable).where(eq(usersTable.email, input.email)).for("update");
    if (existing && existing.tenant_id !== actor.tenantId) invitationError("This email is already associated with another account.", 409);
    if (existing && !existing.deleted_at) invitationError("A user with this email already exists in this workshop.", 409);
    const [pending] = await tx.select().from(userInvitesTable).where(and(
      eq(userInvitesTable.tenant_id, actor.tenantId), eq(userInvitesTable.email, input.email),
      eq(userInvitesTable.status, "pending"), gt(userInvitesTable.expires_at, new Date()),
    ));
    if (pending) invitationError("A pending invite already exists for this email.", 409);
    await tx.update(userInvitesTable).set({ status: "expired" }).where(and(
      eq(userInvitesTable.tenant_id, actor.tenantId), eq(userInvitesTable.email, input.email), eq(userInvitesTable.status, "pending"),
    ));
    const values = {
      name: input.name, role: input.role as typeof usersTable.$inferInsert.role,
      password_hash: null, password_change_required: true, email_verified: false,
      is_active: true, deleted_at: null, last_login_at: null, last_active_at: null, created_by: actor.id,
    };
    if (existing) {
      await tx.update(usersTable).set(values).where(and(eq(usersTable.id, existing.id), eq(usersTable.tenant_id, actor.tenantId)));
      await tx.update(sessionsTable).set({ expires_at: new Date() }).where(eq(sessionsTable.user_id, existing.id));
      invalidateUser(existing.id, actor.tenantId);
    } else {
      await tx.insert(usersTable).values({ ...values, tenant_id: actor.tenantId, email: input.email });
    }
    const [row] = await tx.insert(userInvitesTable).values({
      tenant_id: actor.tenantId, email: input.email, role: input.role as typeof userInvitesTable.$inferInsert.role,
      invited_by: actor.id, token_hash: inviteHash(token), expires_at: new Date(Date.now() + 7 * 86400000),
    }).returning({ id: userInvitesTable.id, email: userInvitesTable.email, role: userInvitesTable.role,
      status: userInvitesTable.status, expires_at: userInvitesTable.expires_at, created_at: userInvitesTable.created_at });
    const [member] = await tx.select({ id: usersTable.id, name: usersTable.name, email: usersTable.email,
      role: usersTable.role, is_active: usersTable.is_active, created_at: usersTable.created_at })
      .from(usersTable).where(and(eq(usersTable.tenant_id, actor.tenantId), eq(usersTable.email, input.email)));
    return { invite: row, member: { ...member, status: "pending", last_login_at: null, last_active_at: null } };
  });
  clearSessionCache();
  return { ...result, token };
}
export async function acceptWorkshopInvite(token: string, password: string, slug: string) {
  const passwordHash = await hashPassword(password);
  const userId = await db.transaction(async tx => {
    const [invite] = await tx.select().from(userInvitesTable).where(eq(userInvitesTable.token_hash, inviteHash(token))).for("update");
    if (!invite || invite.status !== "pending" || invite.expires_at <= new Date()) invitationError("This invitation is invalid, expired or already used.");
    const [tenant] = await tx.select().from(tenantsTable).where(and(eq(tenantsTable.id, invite.tenant_id), eq(tenantsTable.slug, slug), isNull(tenantsTable.deleted_at)));
    if (!tenant || tenant.status === "suspended") invitationError("This workshop is unavailable.", 403);
    const [user] = await tx.select().from(usersTable).where(and(eq(usersTable.tenant_id, tenant.id), eq(usersTable.email, invite.email), isNull(usersTable.deleted_at))).for("update");
    if (!user || !user.is_active || !user.password_change_required) invitationError("This invitation is no longer available.", 403);
    await tx.update(usersTable).set({ password_hash: passwordHash, password_change_required: false, email_verified: true, updated_at: new Date() }).where(eq(usersTable.id, user.id));
    await tx.update(userInvitesTable).set({ status: "accepted", accepted_at: new Date(), accepted_by: user.id }).where(eq(userInvitesTable.id, invite.id));
    await tx.update(sessionsTable).set({ expires_at: new Date() }).where(eq(sessionsTable.user_id, user.id));
    return user.id;
  });
  invalidateUser(userId);
  clearSessionCache();
  return { ok: true, tenantSlug: slug };
}

/** A revoked invitation must not be reactivated via password reset. */
export async function canFinishPasswordSetup(tx: any, user: { id: string; tenant_id: string | null; email: string; password_change_required: boolean }) {
  if (!user.password_change_required) return true;
  const [invite] = await tx.select({ id: userInvitesTable.id }).from(userInvitesTable).where(and(
    eq(userInvitesTable.tenant_id, user.tenant_id!), eq(userInvitesTable.email, user.email),
    sql`${userInvitesTable.status} IN ('pending','accepted')`,
  )).limit(1);
  return !!invite;
}
