import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import {
  db, pool, tenantsTable, usersTable, userInvitesTable, sessionsTable,
  passwordResetTokensTable, emailVerificationTokensTable,
} from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import teamRouter from "../routes/team.js";
import { acceptWorkshopInvite, inviteHash } from "../services/workshopInvites.js";

assert.equal(databaseConnectionConfig().environment, "development");
process.env.DEVELOPMENT_OUTBOUND_MESSAGING = "";
const tenantId = randomUUID(), foreignTenantId = randomUUID();
const uniqueEmail = () => `${randomUUID()}@example.invalid`;
try {
  await db.insert(tenantsTable).values([
    { id: tenantId, name: "Team details fixture", slug: `team-${tenantId}` },
    { id: foreignTenantId, name: "Other fixture", slug: `team-${foreignTenantId}` },
  ]);
  const roles = ["owner", "admin", "admin", "service_advisor", "technician", "cashier"] as const;
  const members = await db.insert(usersTable).values(roles.map((role, i) => ({
    tenant_id: tenantId, role, name: `Fixture ${i}`, email: uniqueEmail(), is_active: true,
    phone: "+971000000000", email_verified: true, phone_verified: true,
  }))).returning();
  const [owner, admin, secondAdmin, advisor, technician, cashier] = members;
  const [foreign] = await db.insert(usersTable).values({
    tenant_id: foreignTenantId, name: "Foreign", email: uniqueEmail(), role: "technician",
  }).returning();
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    const actor = members.find(m => m.id === req.get("x-actor")) ?? owner;
    req.user = { id: actor.id, role: req.get("x-claimed-role") ?? actor.role, name: actor.name, tenantId };
    req.tenant = { id: tenantId, slug: `team-${tenantId}`, name: "Team details fixture" };
    req.log = { error() {} };
    next();
  });
  app.use("/team", teamRouter);
  const edit = (actor: typeof owner, target: typeof owner, body: object) => request(app)
    .patch(`/team/${target.id}/details`).set("x-actor", actor.id).send(body);
  const body = (member: typeof owner, name = "Updated member") => ({ name, email: member.email, phone: "+971000000001" });

  // Both managers may edit staff; only Owners may manage Admin accounts.
  for (const staff of [advisor, technician, cashier]) {
    await edit(admin, staff, body(staff)).expect(200);
  }
  await edit(owner, admin, body(admin)).expect(200);
  await edit(admin, owner, body(owner)).expect(403);
  await edit(admin, secondAdmin, body(secondAdmin)).expect(403);
  await edit(owner, owner, body(owner)).expect(403);
  await edit(admin, admin, body(admin)).expect(403);
  await edit(advisor, technician, body(technician)).expect(403);
  await edit(owner, foreign, body(foreign)).expect(404);
  await edit(owner, technician, { ...body(technician), role: "owner" }).expect(400);
  await edit(owner, technician, { ...body(technician), name: "   " }).expect(400);
  await edit(owner, technician, { ...body(technician), email: "invalid" }).expect(400);
  await edit(owner, technician, { ...body(technician), phone: "1".repeat(41) }).expect(400);
  await edit(owner, technician, { ...body(technician), email: foreign.email.toUpperCase() }).expect(409);

  // Stale claims cannot bypass live role/activity checks under row locks.
  await request(app).patch(`/team/${technician.id}/details`).set("x-actor", admin.id)
    .set("x-claimed-role", "owner").send(body(technician)).expect(200);
  await request(app).patch(`/team/${owner.id}/details`).set("x-actor", admin.id)
    .set("x-claimed-role", "owner").send(body(owner)).expect(403);
  await db.update(usersTable).set({ role: "cashier" }).where(eq(usersTable.id, admin.id));
  await edit(admin, technician, body(technician)).expect(403);
  await db.update(usersTable).set({ role: "admin", is_active: false }).where(eq(usersTable.id, admin.id));
  await edit(admin, technician, body(technician)).expect(403);
  await db.update(usersTable).set({ is_active: true }).where(eq(usersTable.id, admin.id));

  // Email edits revoke sessions, old recovery links and the old Google identity.
  const future = new Date(Date.now() + 86400000);
  await db.update(usersTable).set({ google_id: `fixture-${randomUUID()}` }).where(eq(usersTable.id, technician.id));
  const [session] = await db.insert(sessionsTable).values({
    user_id: technician.id, token_hash: randomUUID(), expires_at: future, auth_method: "password",
  }).returning();
  const [reset] = await db.insert(passwordResetTokensTable).values({
    user_id: technician.id, token_hash: randomUUID(), expires_at: future,
  }).returning();
  const [verification] = await db.insert(emailVerificationTokensTable).values({
    user_id: technician.id, token_hash: randomUUID(), expires_at: future,
  }).returning();
  const newEmail = uniqueEmail();
  const response = await edit(admin, technician, {
    name: "  Updated technician  ", email: newEmail.toUpperCase(), phone: "",
  }).expect(200);
  assert.equal(response.body.emailChanged, true);
  const [updated] = await db.select().from(usersTable).where(eq(usersTable.id, technician.id));
  assert.equal(updated.name, "Updated technician");
  assert.equal(updated.email, newEmail);
  assert.equal(updated.phone, null);
  assert.equal(updated.email_verified, false);
  assert.equal(updated.phone_verified, false);
  assert.equal(updated.google_id, null);
  assert.ok((await db.select().from(sessionsTable).where(eq(sessionsTable.id, session.id)))[0].expires_at <= new Date());
  assert.ok((await db.select().from(passwordResetTokensTable).where(eq(passwordResetTokensTable.id, reset.id)))[0].used_at);
  assert.ok((await db.select().from(emailVerificationTokensTable).where(eq(emailVerificationTokensTable.id, verification.id)))[0].used_at);
  const list = (await request(app).get("/team").set("x-actor", owner.id).expect(200)).body;
  assert.equal(list.members.find((m: any) => m.id === technician.id).email, newEmail);
  const [unchangedOwner] = await db.select().from(usersTable).where(eq(usersTable.id, owner.id));
  assert.equal(unchangedOwner.name, owner.name);

  // Name/phone-only edits don't sign the member out.
  const [advisorSession] = await db.insert(sessionsTable).values({
    user_id: advisor.id, token_hash: randomUUID(), expires_at: future, auth_method: "password",
  }).returning();
  const profileOnly = await edit(admin, advisor, body(advisor, "Advisor renamed")).expect(200);
  assert.equal(profileOnly.body.emailChanged, false);
  assert.ok((await db.select().from(sessionsTable).where(eq(sessionsTable.id, advisorSession.id)))[0].expires_at > new Date());

  // Pending invitations move to the new email, and links sent to the old one stop working.
  await db.update(usersTable).set({ password_change_required: true }).where(eq(usersTable.id, cashier.id));
  const oldToken = randomUUID();
  const [invite] = await db.insert(userInvitesTable).values({
    tenant_id: tenantId, email: cashier.email, role: "cashier", token_hash: inviteHash(oldToken),
    invited_by: owner.id, expires_at: future,
  }).returning();
  const pendingEmail = uniqueEmail();
  await edit(owner, cashier, { name: "Pending cashier", email: pendingEmail, phone: null }).expect(200);
  assert.equal((await db.select().from(userInvitesTable).where(eq(userInvitesTable.id, invite.id)))[0].status, "cancelled");
  const pending = await db.select().from(userInvitesTable).where(and(
    eq(userInvitesTable.tenant_id, tenantId), eq(userInvitesTable.email, pendingEmail),
  ));
  assert.equal(pending.length, 1);
  assert.equal(pending[0].status, "pending");
  await assert.rejects(acceptWorkshopInvite(oldToken, "FixtureOnly!293", `team-${tenantId}`));
  // Existing role, suspension and removal actions retain the same hierarchy.
  await request(app).patch(`/team/${advisor.id}/role`).set("x-actor", admin.id)
    .send({ role: "owner" }).expect(403);
  await request(app).patch(`/team/${owner.id}/status`).set("x-actor", admin.id)
    .send({ is_active: false }).expect(403);
  await request(app).delete(`/team/${owner.id}`).set("x-actor", admin.id).expect(403);
  await request(app).patch(`/team/${advisor.id}/role`).set("x-actor", owner.id)
    .send({ role: "cashier" }).expect(200);
  await request(app).patch(`/team/${advisor.id}/status`).set("x-actor", owner.id)
    .send({ is_active: false }).expect(200);
  await request(app).patch(`/team/${advisor.id}/status`).set("x-actor", owner.id)
    .send({ is_active: true }).expect(200);
  await request(app).delete(`/team/${advisor.id}`).set("x-actor", owner.id).expect(200);
  await edit(owner, advisor, body(advisor)).expect(404);
  console.log("PASS team details: manager hierarchy, tenant isolation, validation, persisted edits, session/recovery safety and invitation replacement");
} finally {
  await db.delete(tenantsTable).where(eq(tenantsTable.id, tenantId));
  await db.delete(tenantsTable).where(eq(tenantsTable.id, foreignTenantId));
  await pool.end();
}
