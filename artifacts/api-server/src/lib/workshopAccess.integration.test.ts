import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { once } from "node:events";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { db, pool, tenantsTable, usersTable, sessionsTable, userInvitesTable, jobsTable,
  jobStatusHistoryTable, passwordResetTokensTable, emailVerificationTokensTable } from "@workspace/db";
import { developmentConnectionConfig } from "../../../../lib/db/src/connectionConfig";
import { hashPassword } from "./passwords";
import { authSiteUrl } from "./authLinks";
import { tenantMiddleware } from "../middleware/requireTenant";
import router from "../routes/index";
import { createWorkshopInvite } from "../services/workshopInvites";

const mail = vi.hoisted(() => ({ sent: [] as { to: string; html: string }[] }));
vi.mock("../services/email.js", async importOriginal => {
  const actual = await importOriginal<any>();
  return { ...actual, sendEmail: vi.fn(async (input: any) => { mail.sent.push(input); return { success: true, id: "fixture-mail" }; }) };
});
// Only the external object-storage transfer is stubbed; upload/confirmation
// endpoints, permission checks and evidence records use the real HTTP/DB stack.
vi.mock("../services/reportEvidence.js", async importOriginal => {
  const actual = await importOriginal<any>();
  return { ...actual,
    reserveEvidence: vi.fn(async () => ({ uploadURL: "https://example.invalid/fixture-upload", objectPath: `/objects/access-fixture/${randomUUID()}` })),
    confirmEvidence: vi.fn(async (asset: any) => ({ object_path: asset.object_path, content_type: asset.content_type, size: asset.size })),
  };
});

developmentConnectionConfig();
const tenantId = randomUUID(), foreignTenantId = randomUUID(), slug = `access-${tenantId}`;
const password = randomBytes(20).toString("hex");
const app = express();
app.use(express.json());
app.use((req: any, _res, next) => { req.log = { error() {}, warn() {}, info() {} }; next(); });
app.use("/api", tenantMiddleware, router);
const actors: Record<string, any> = {};
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const call = (role: string, method: string, path: string, body?: any) =>
  (request(app) as any)[method](`/api${path}${path.includes("?") ? "&" : "?"}tenant=${slug}`)
    .set("x-session-token", actors[role].token).send(body);
let assigned: any, unassigned: any;
async function invite(label: string, role = "technician") {
  const email = `${label}-${randomUUID()}@example.invalid`;
  const response = await call("owner", "post", "/team/invite", { email, name: "Fixture invite", role }).expect(201);
  const html = mail.sent.at(-1)!.html;
  const token = html.match(/accept-invite\?token=([a-f0-9]{64})/)?.[1];
  expect(token).toBeTruthy();
  return { email, response, token: token!, html };
}
beforeAll(async () => {
  await db.insert(tenantsTable).values([
    { id: tenantId, slug, name: "Access fixture", status: "active", timezone: "Asia/Dubai" },
    { id: foreignTenantId, slug: `foreign-${tenantId}`, name: "Foreign access fixture" },
  ]);
  const hashed = await hashPassword(password);
  for (const role of ["owner", "admin", "admin2", "technician", "otherTech", "service_advisor", "foreign"]) {
    const [user] = await db.insert(usersTable).values({
      tenant_id: role === "foreign" ? foreignTenantId : tenantId, email: `${role}-${randomUUID()}@example.invalid`,
      name: `Access ${role}`, role: (["admin2"].includes(role) ? "admin" : ["otherTech", "foreign"].includes(role) ? "technician" : role) as any,
      password_hash: hashed, last_login_at: new Date(),
    }).returning();
    const token = randomBytes(32).toString("hex");
    await db.insert(sessionsTable).values({ user_id: user.id, token_hash: digest(token), expires_at: new Date(Date.now() + 3600000) });
    actors[role] = { ...user, token };
  }
  [assigned, unassigned] = await db.insert(jobsTable).values([
    { tenant_id: tenantId, seq: 1, ref: "ACCESS-1", type: "quick_repair", status: "in_progress", technician_id: actors.technician.id },
    { tenant_id: tenantId, seq: 2, ref: "ACCESS-2", type: "service_job", status: "on_hold", technician_id: actors.otherTech.id },
  ]).returning();
}, 30000);
afterAll(async () => {
  await db.delete(tenantsTable).where(eq(tenantsTable.id, tenantId));
  await db.delete(tenantsTable).where(eq(tenantsTable.id, foreignTenantId));
  await pool.end();
}, 30000);

describe.sequential("workshop account lifecycle and HTTP authorization", () => {
  it("uses only the canonical production domain and isolated preview domain", () => {
    expect(authSiteUrl({ REPLIT_DEPLOYMENT: "1", APP_URL: "https://ceeda.me" } as any)).toBe("https://www.getceeda.com");
    expect(authSiteUrl({ REPLIT_DEV_DOMAIN: "fixture.replit.dev", APP_URL: "https://ceeda.me" } as any)).toBe("https://fixture.replit.dev");
  });
  it("flags only identifiable legacy invite accounts and preserves completed password resets", async () => {
    const client = await pool.connect();
    const schema = `access_migration_${randomBytes(6).toString("hex")}`;
    try {
      await client.query("BEGIN");
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET LOCAL search_path TO ${schema}`);
      await client.query(`CREATE TABLE users(id uuid PRIMARY KEY, tenant_id uuid, email text, deleted_at timestamptz);
        CREATE TABLE user_invites(tenant_id uuid,email text,status text,token_hash text,created_at timestamptz);
        CREATE TABLE password_reset_tokens(user_id uuid,used_at timestamptz);
        CREATE TABLE sessions(user_id uuid,expires_at timestamptz);`);
      const legacy = randomUUID(), reset = randomUUID(), owner = randomUUID(), modern = randomUUID();
      for (const [id, email] of [[legacy, "legacy"], [reset, "reset"], [owner, "owner"], [modern, "modern"]]) {
        await client.query("INSERT INTO users VALUES($1,$2,$3,NULL)", [id, tenantId, email]);
        await client.query("INSERT INTO sessions VALUES($1,now()+interval '1 hour')", [id]);
      }
      for (const [email, token] of [["legacy", "old"], ["reset", "old-reset"], ["modern", "v2:hash"]]) {
        await client.query("INSERT INTO user_invites VALUES($1,$2,'pending',$3,now()-interval '1 day')", [tenantId, email, token]);
      }
      await client.query("INSERT INTO password_reset_tokens VALUES($1,now())", [reset]);
      const migration = await readFile(new URL("../../../../lib/db/migrations/0017_secure_workshop_invites.sql", import.meta.url), "utf8");
      await client.query(migration);
      const { rows } = await client.query("SELECT email,password_change_required FROM users ORDER BY email");
      expect(rows).toEqual([
        { email: "legacy", password_change_required: true },
        { email: "modern", password_change_required: false },
        { email: "owner", password_change_required: false },
        { email: "reset", password_change_required: false },
      ]);
      const { rows: sessions } = await client.query("SELECT user_id FROM sessions WHERE expires_at<=now()");
      expect(sessions.map(row => row.user_id)).toEqual([legacy]);
      await client.query(migration); // Repeatable without changing the cohort.
    } finally { await client.query("ROLLBACK"); client.release(); }
  }, 30000);
  it("creates one Pending person, sends no password, and atomically consumes the link", async () => {
    const created = await invite("single");
    expect(created.html).not.toContain("Temporary password");
    expect(created.html).toContain("one-time link");
    expect(created.response.body.invite).not.toHaveProperty("token_hash");
    expect(created.response.body).not.toHaveProperty("inviteUrl");
    const [stored] = await db.select().from(userInvitesTable).where(eq(userInvitesTable.id, created.response.body.invite.id));
    expect(stored.token_hash).toBe(`v2:${digest(created.token)}`);
    const [placeholder] = await db.select().from(usersTable).where(eq(usersTable.email, created.email));
    expect(placeholder.password_hash).toBeNull();
    let team = (await call("owner", "get", "/team").expect(200)).body;
    expect(team.members.filter((m: any) => m.email === created.email)).toHaveLength(1);
    expect(team.invites.filter((i: any) => i.email === created.email)).toHaveLength(0);
    expect(team.members.find((m: any) => m.email === created.email).status).toBe("pending");
    const accept = () => request(app).post("/api/auth/accept-invite").send({ token: created.token, newPassword: password, tenantSlug: slug });
    const races = await Promise.all([accept(), accept()]);
    expect(races.map(r => r.status).sort()).toEqual([200, 400]);
    team = (await call("owner", "get", "/team").expect(200)).body;
    expect(team.members.find((m: any) => m.email === created.email).status).toBe("pending");
    const login = await request(app).post("/api/auth/login").send({ email: created.email, password, tenantSlug: slug }).expect(200);
    expect(login.body.user.emailVerified).toBe(true);
    team = (await call("owner", "get", "/team").expect(200)).body;
    expect(team.members.find((m: any) => m.email === created.email).status).toBe("active");
    expect(team.members.find((m: any) => m.email === created.email).last_login_at).toBeTruthy();
  }, 30000);
  it("rejects revoked, expired and wrong-workshop invitations without changing a password", async () => {
    const revoked = await invite("revoked");
    await call("owner", "delete", `/team/invites/${revoked.response.body.invite.id}`).expect(200);
    await request(app).post("/api/auth/accept-invite").send({ token: revoked.token, newPassword: password, tenantSlug: slug }).expect(400);
    const expired = await invite("expired");
    await db.update(userInvitesTable).set({ expires_at: new Date(0) }).where(eq(userInvitesTable.id, expired.response.body.invite.id));
    await request(app).post("/api/auth/accept-invite").send({ token: expired.token, newPassword: password, tenantSlug: slug }).expect(400);
    const wrong = await invite("wrong-shop");
    await request(app).post("/api/auth/accept-invite").send({ token: wrong.token, newPassword: password, tenantSlug: "another-workshop" }).expect(403);
    const [user] = await db.select().from(usersTable).where(eq(usersTable.email, wrong.email));
    expect(user.password_hash).toBeNull();
  }, 30000);
  it("forces legacy temporary-password accounts to choose a DIFFERENT password before a session", async () => {
    const email = `${randomUUID()}@example.invalid`;
    const [user] = await db.insert(usersTable).values({ tenant_id: tenantId, email, name: "Legacy fixture", role: "technician",
      password_hash: await hashPassword(password), password_change_required: true }).returning();
    await db.insert(userInvitesTable).values({ tenant_id: tenantId, email, role: "technician",
      token_hash: randomBytes(32).toString("hex"), expires_at: new Date(Date.now() + 60000), invited_by: actors.owner.id });
    const oldSession = randomBytes(32).toString("hex");
    await db.insert(sessionsTable).values({ user_id: user.id, token_hash: digest(oldSession), expires_at: new Date(Date.now() + 3600000) });
    await request(app).get(`/api/jobs?tenant=${slug}`).set("x-session-token", oldSession).expect(403);
    await request(app).get("/api/auth/me").set("x-session-token", oldSession).expect(403);
    const login = await request(app).post("/api/auth/login").send({ email, password, tenantSlug: slug }).expect(403);
    expect(login.body.code).toBe("password_setup_required");
    expect(login.body).not.toHaveProperty("sessionToken");
    await request(app).post("/api/auth/reset-password").send({ token: login.body.passwordSetupToken, newPassword: password }).expect(400);
    const newPassword = randomBytes(20).toString("hex");
    const races = await Promise.all([1, 2].map(() => request(app).post("/api/auth/reset-password").send({ token: login.body.passwordSetupToken, newPassword })));
    expect(races.map(r => r.status).sort()).toEqual([200, 400]);
    await request(app).post("/api/auth/login").send({ email, password: newPassword, tenantSlug: slug }).expect(200);
    const [updated] = await db.select().from(usersTable).where(eq(usersTable.id, user.id));
    expect(updated.password_change_required).toBe(false);
  }, 30000);
  it("shows unverified status, sends workshop verification links and consumes them once", async () => {
    const account = await request(app).get("/api/auth/account").set("x-session-token", actors.owner.token).expect(200);
    expect(account.body.user.emailVerified).toBe(false);
    await request(app).post("/api/auth/resend-verification").send({ email: actors.owner.email, tenantSlug: slug }).expect(200);
    const token = mail.sent.at(-1)!.html.match(/verify-email\?token=([a-f0-9]{64})/)![1];
    expect(mail.sent.at(-1)!.html).toContain(`/${slug}/verify-email`);
    const verified = await request(app).post("/api/auth/verify-email").send({ token }).expect(200);
    expect(verified.body.tenantSlug).toBe(slug);
    await request(app).post("/api/auth/verify-email").send({ token }).expect(400);
    const fresh = await request(app).get("/api/auth/account").set("x-session-token", actors.owner.token).expect(200);
    expect(fresh.body.user.emailVerified).toBe(true);
  }, 30000);
  it("blocks every billing route for admins and technicians; allows the owner", async () => {
    for (const role of ["admin", "technician"]) {
      for (const [method, path] of [["get", "/billing/usage"], ["get", "/billing/invoices"],
        ["post", "/billing/checkout"], ["post", "/billing/upgrade"], ["post", "/billing/portal"]]) {
        await call(role, method, path, method === "post" ? { plan_key: "professional" } : undefined).expect(403);
      }
    }
    await call("owner", "get", "/billing/usage").expect(200);
    await call("owner", "get", "/billing/invoices").expect(200);
  }, 30000);
  it("protects self and owner rows and prevents admin demotion bypasses", async () => {
    for (const [method, path, body] of [
      ["patch", `/team/${actors.admin.id}/role`, { role: "technician" }],
      ["patch", `/team/${actors.admin.id}/status`, { is_active: false }],
      ["delete", `/team/${actors.admin.id}`, undefined],
      ["patch", `/team/${actors.admin2.id}/role`, { role: "technician" }],
      ["patch", `/team/${actors.admin2.id}/status`, { is_active: false }],
      ["delete", `/team/${actors.admin2.id}`, undefined],
      ["patch", `/team/${actors.owner.id}/role`, { role: "technician" }],
    ] as any[]) await call("admin", method, path, body).expect(403);
    await call("admin", "post", "/team/invite", { email: `${randomUUID()}@example.invalid`, name: "Admin", role: "admin" }).expect(403);
    await call("technician", "get", "/team").expect(403);
    await call("technician", "patch", `/team/${actors.admin.id}/role`, { role: "owner" }).expect(403);
    const fixture = await invite("admin-invite", "admin");
    await call("admin", "delete", `/team/invites/${fixture.response.body.invite.id}`).expect(403);
    await call("owner", "delete", `/team/invites/${fixture.response.body.invite.id}`).expect(200);
    await call("admin", "patch", `/team/${actors.service_advisor.id}/role`, { role: "technician" }).expect(200);
  }, 30000);
  it("enforces assigned Job Cards/Express on GET, nested writes, reports and alternate financial routes", async () => {
    const list = await call("technician", "get", "/jobs").expect(200);
    expect(list.body.data.map((j: any) => j.id)).toContain(assigned.id);
    expect(list.body.data.map((j: any) => j.id)).not.toContain(unassigned.id);
    const detail = await call("technician", "get", `/jobs/${assigned.id}`).expect(200);
    expect(detail.body.job).not.toHaveProperty("client_phone");
    expect(detail.body).not.toHaveProperty("invoices");
    await call("technician", "get", `/jobs/${unassigned.id}`).expect(403);
    await call("technician", "post", `/jobs/${unassigned.id}/notes`, { note: "Forbidden" }).expect(403);
    await call("technician", "post", `/jobs/${unassigned.id}/parts`, { description: "Forbidden", qty: 1 }).expect(403);
    await call("technician", "post", `/jobs/${unassigned.id}/status`, { status: "in_progress" }).expect(403);
    await call("technician", "get", `/job-reports/job/${unassigned.id}`).expect(403);
    await call("technician", "post", `/job-reports/job/${unassigned.id}`, {}).expect(403);
    for (const path of ["/invoices", "/quotations", "/bookings", `/jobs/${assigned.id}/check-in`,
      `/invoices/${randomUUID()}/pdf?token=fixture`, `/quotations/${randomUUID()}/pdf?token=fixture`]) {
      await call("technician", "get", path).expect(403);
    }
    await call("admin", "get", `/jobs/${unassigned.id}`).expect(200);
    await call("owner", "get", `/jobs/${unassigned.id}`).expect(200);
    await call("foreign", "get", `/jobs/${assigned.id}`).expect(403);
  }, 30000);
  it("lets only the assigned report technician correct, replace evidence and resubmit a rejected completion", async () => {
    let response = await call("technician", "post", `/job-reports/job/${assigned.id}`, {}).expect(201);
    let report = response.body.report;
    const root = `/job-reports/${report.id}`;
    const body = { ...report.body, tasks: [{ id: randomUUID(), description: "Completed fixture service", status: "completed", reason: "" }], comments: "Work completed and checked." };
    report = (await call("technician", "put", root, { revision: report.revision, body }).expect(200)).body.report;
    report = (await call("technician", "post", `${root}/action`, { revision: report.revision, action: "submit" }).expect(200)).body.report;
    expect(report.status).toBe("submitted");
    const [completed] = await db.select().from(jobsTable).where(eq(jobsTable.id, assigned.id));
    expect(completed.status).toBe("completed");
    await call("technician", "put", root, { revision: report.revision, body }).expect(409);
    response = await call("owner", "post", `${root}/action`, { revision: report.revision, action: "reject", reason: "Clarify final checks and replace evidence." }).expect(200);
    report = response.body.report; expect(report.status).toBe("rejected");
    response = await call("technician", "get", root).expect(200);
    expect(response.body.can_edit).toBe(true); expect(response.body.can_submit).toBe(true);
    await db.update(jobsTable).set({ technician_id: actors.otherTech.id }).where(eq(jobsTable.id, assigned.id));
    expect((await call("technician", "get", root).expect(200)).body.can_edit).toBe(false);
    await call("technician", "put", root, { revision: report.revision, body }).expect(403);
    await call("technician", "post", `${root}/upload`, { name: "denied.png", size: 64, contentType: "image/png" }).expect(403);
    await call("technician", "post", `${root}/action`, { revision: report.revision, action: "submit" }).expect(403);
    await db.update(jobsTable).set({ technician_id: actors.technician.id }).where(eq(jobsTable.id, assigned.id));
    await call("otherTech", "put", root, { revision: report.revision, body }).expect(403);
    const uploadInput = { name: "replacement.png", size: 64, contentType: "image/png" };
    await call("otherTech", "post", `${root}/upload`, uploadInput).expect(403);
    const upload = await call("technician", "post", `${root}/upload`, uploadInput).expect(200);
    await call("technician", "post", `${root}/assets/${upload.body.asset_id}/confirm`, {}).expect(200);
    const correctedBody = { ...body, comments: "Work completed; final checks clarified.",
      photos: [{ id: randomUUID(), asset_id: upload.body.asset_id, label: "after", caption: "Replacement evidence", annotation: "", related_id: null }] };
    report = (await call("technician", "put", root, { revision: report.revision, body: correctedBody }).expect(200)).body.report;
    report = (await call("technician", "post", `${root}/action`, { revision: report.revision, action: "submit" }).expect(200)).body.report;
    expect(report.status).toBe("submitted"); expect(report.body.photos).toHaveLength(1);
    expect((await call("technician", "get", root).expect(200)).body.can_edit).toBe(false);
    expect((await db.select().from(jobsTable).where(eq(jobsTable.id, assigned.id)))[0].status).toBe("completed");
    const events = await pool.query("SELECT count(*)::int AS n FROM job_status_history WHERE job_id=$1 AND to_status='completed'", [assigned.id]);
    expect(events.rows[0].n).toBe(1); // Corrections do not complete/time the job twice.
    report = (await call("owner", "post", `${root}/action`, { revision: report.revision, action: "approve" }).expect(200)).body.report;
    expect(report.status).toBe("approved");
    report = (await call("owner", "post", `${root}/action`, { revision: report.revision, action: "amend", reason: "Manager-only historical amendment." }).expect(200)).body.report;
    const ordinaryHistory = await call("technician", "get", root).expect(200);
    expect(ordinaryHistory.body.can_edit).toBe(false); expect(ordinaryHistory.body.can_submit).toBe(false);
    await call("technician", "put", root, { revision: report.revision, body: report.body }).expect(403);
    await call("technician", "post", `${root}/upload`, uploadInput).expect(403);
  }, 45000);
  it("preserves read-only personal completed history after reassignment", async () => {
    const report = await call("technician", "post", `/job-reports/job/${assigned.id}`, {}).expect(201);
    await db.update(jobsTable).set({ status: "delivered", technician_id: actors.otherTech.id }).where(eq(jobsTable.id, assigned.id));
    await db.insert(jobStatusHistoryTable).values({ tenant_id: tenantId, job_id: assigned.id,
      from_status: "in_progress", to_status: "completed", changed_by: actors.technician.id });
    const history = await call("technician", "get", "/jobs?view=history").expect(200);
    expect(history.body.data.map((j: any) => j.id)).toContain(assigned.id);
    const detail = await call("technician", "get", `/jobs/${assigned.id}`).expect(200);
    expect(detail.body.read_only).toBe(true);
    await call("technician", "post", `/jobs/${assigned.id}/status`, { status: "in_progress" }).expect(403);
    const id = report.body.report.id;
    const read = await call("technician", "get", `/job-reports/${id}`).expect(200);
    expect(read.body.can_edit ?? read.body.permissions?.can_edit).toBe(false);
    await call("technician", "put", `/job-reports/${id}`, { revision: read.body.report.revision, body: read.body.report.body }).expect(403);
  }, 30000);
  it.runIf(process.env.RUN_ACCESS_BROWSER === "1")("checks invitation, team, account verification and logout in Chromium", async () => {
    const email = `browser-${randomUUID()}@example.invalid`;
    const created = await createWorkshopInvite({ id: actors.owner.id, tenantId, role: "owner" }, { email, name: "Browser invite fixture", role: "technician" });
    const verificationToken = randomBytes(32).toString("hex");
    await db.update(usersTable).set({ email_verified: false }).where(eq(usersTable.id, actors.owner.id));
    await db.insert(emailVerificationTokensTable).values({ user_id: actors.owner.id,
      token_hash: digest(verificationToken), expires_at: new Date(Date.now() + 3600000) });
    const session = (who: string) => ({ userId: actors[who].id, name: actors[who].name, email: actors[who].email, role: actors[who].role,
      tenantId, tenantSlug: slug, sessionToken: actors[who].token, tenantName: "Access fixture" });
    const child = spawn("node", ["../../artifacts/web-app/tests/workshop-access.browser.test.mjs"], {
      stdio: "inherit", env: { ...process.env, ACCESS_BROWSER_FIXTURE: JSON.stringify({
        owner: session("owner"), admin: session("admin"), invite: { email, token: created.token }, password, verificationToken,
      }) },
    });
    try {
      const [code] = await once(child, "exit"); expect(code).toBe(0);
    } finally {
      // The browser deliberately signed out the owner; keep the following
      // server-side revocation test independent even if browser cleanup fails.
      actors.owner.token = randomBytes(32).toString("hex");
      await db.insert(sessionsTable).values({ user_id: actors.owner.id, token_hash: digest(actors.owner.token), expires_at: new Date(Date.now() + 3600000) });
    }
  }, 120000);
  it("records activity and rejects revoked sessions even after a warm authorization lookup", async () => {
    await call("admin", "get", "/team").expect(200);
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, actors.admin.id));
    expect(user.last_active_at).not.toBeNull();
    await call("owner", "patch", `/team/${actors.admin.id}/status`, { is_active: false }).expect(200);
    await call("admin", "get", "/team").expect(401);
    await request(app).post("/api/auth/logout").set("x-session-token", actors.owner.token).expect(200);
    await call("owner", "get", "/team").expect(401);
  }, 30000);
});
