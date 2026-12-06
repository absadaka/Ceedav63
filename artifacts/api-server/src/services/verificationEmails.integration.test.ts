import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db, pool, usersTable, tenantsTable, emailVerificationTokensTable, verificationEmailDeliveriesTable } from "@workspace/db";
import { developmentConnectionConfig } from "../../../../lib/db/src/connectionConfig";
import { drainVerificationEmails, queueVerificationEmail, startVerificationEmailWorker } from "./verificationEmails";
import authRouter from "../routes/auth";

const mail = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("./email.js", async original => ({
  ...await original<any>(),
  sendEmail: mail.send,
}));

// Refuse to run fixtures against the live database, independent of NODE_ENV.
developmentConnectionConfig();
const tenantId = randomUUID(), slug = `verification-fixture-${tenantId}`;
const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.log = { warn() {}, error() {} } as any; next(); });
app.use("/api", authRouter);
const fixtureUsers: string[] = [];
let user: typeof usersTable.$inferSelect;
const send = vi.fn(async (_input: Parameters<NonNullable<Parameters<typeof drainVerificationEmails>[1]>>[0]) =>
  ({ success: true, id: "test-provider-accepted" }));
const rawToken = () => String(send.mock.calls.at(-1)![0].html).match(/verify-email\?token=([a-f0-9]{64})/)![1];
async function queue(tx?: Parameters<typeof queueVerificationEmail>[0]) {
  const insert = (transaction: Parameters<typeof queueVerificationEmail>[0]) =>
    queueVerificationEmail(transaction, user.id, user.email, user.name, tenantId, "Verification fixture", slug);
  if (tx) await insert(tx);
  else await db.transaction(insert);
}
async function jobs() {
  return db.select().from(verificationEmailDeliveriesTable).where(eq(verificationEmailDeliveriesTable.user_id, user.id));
}
async function tokens() {
  return db.select().from(emailVerificationTokensTable).where(eq(emailVerificationTokensTable.user_id, user.id));
}
async function makeDue() {
  await db.update(verificationEmailDeliveriesTable).set({ next_attempt_at: new Date(0) })
    .where(eq(verificationEmailDeliveriesTable.user_id, user.id));
}
async function child(mode: "crash" | "recover") {
  const proc = spawn(process.execPath, ["--import", "tsx",
    fileURLToPath(new URL("./verificationEmails.fixture.ts", import.meta.url)), user.id, mode], {
    env: { ...process.env, NODE_ENV: "test", DEVELOPMENT_OUTBOUND_MESSAGING: "1" },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  return new Promise<{ key: string; payloadHash: string }>((resolve, reject) => {
    let message: any;
    const timeout = setTimeout(() => { proc.kill("SIGKILL"); reject(new Error("Fixture timed out")); }, 30_000);
    proc.on("message", value => { message = value; });
    proc.once("error", reject);
    proc.once("exit", (code, signal) => {
      clearTimeout(timeout);
      if (!message || (mode === "crash" ? signal !== "SIGKILL" : code !== 0)) {
        reject(new Error("Fixture did not reach the expected delivery boundary"));
      } else resolve(message);
    });
  });
}

beforeAll(async () => {
  const migration = await readFile(new URL("../../../../lib/db/migrations/0021_verification_email_deliveries.sql", import.meta.url), "utf8");
  await pool.query(migration);
  await pool.query(migration); // Additive rollout is repeatable.
  await db.insert(tenantsTable).values({ id: tenantId, slug, name: "Verification fixture" });
});
beforeEach(async () => {
  vi.stubEnv("DEVELOPMENT_OUTBOUND_MESSAGING", "1");
  send.mockReset().mockResolvedValue({ success: true, id: "test-provider-accepted" });
  // Any accidental request-triggered send is still intercepted, never real.
  mail.send.mockReset().mockResolvedValue({ success: false, reason: "fixture-disabled" });
  [user] = await db.insert(usersTable).values({
    tenant_id: tenantId, email: `verify-${randomUUID()}@example.invalid`,
    name: "Verification fixture", role: "owner", is_active: true, email_verified: false,
  }).returning();
  fixtureUsers.push(user.id);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  for (const id of fixtureUsers) await db.delete(usersTable).where(eq(usersTable.id, id));
  await db.delete(tenantsTable).where(eq(tenantsTable.id, tenantId));
  await pool.end();
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("durable verification emails (real development PostgreSQL, fake delivery only)", { timeout: 30_000 }, () => {
  it("saves only the token hash and rolls back delivery intent with account writes", async () => {
    await expect(db.transaction(async tx => { await queue(tx); throw new Error("abort signup"); })).rejects.toThrow("abort signup");
    expect(await jobs()).toHaveLength(0);
    expect(await tokens()).toHaveLength(0);
    await queue();
    const [token] = await tokens();
    expect(token.token_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(token.expires_at.getTime() - Date.now()).toBeGreaterThan(23 * 3600000);
    await drainVerificationEmails(user.id, send);
    const raw = rawToken();
    expect(token.token_hash).toBe(createHash("sha256").update(raw).digest("hex"));
    expect(JSON.stringify(await jobs())).not.toContain(raw);
    expect((await jobs())[0]).toMatchObject({ status: "sent", attempts: 1, last_error: null });
    await drainVerificationEmails(user.id, send);
    expect(send).toHaveBeenCalledOnce();
  });

  it.each(["reject", "throw"])("persists %s failure, waits for backoff, and retries the identical link", async mode => {
    await queue();
    if (mode === "throw") send.mockRejectedValueOnce(new Error("secret provider details"));
    else send.mockResolvedValueOnce({ success: false } as any);
    await drainVerificationEmails(user.id, send);
    const first = send.mock.calls[0][0];
    expect((await jobs())[0]).toMatchObject({ status: "pending", attempts: 1, last_error: "delivery_failed" });
    expect((await jobs())[0].next_attempt_at.getTime()).toBeGreaterThan(Date.now());
    await drainVerificationEmails(user.id, send);
    expect(send).toHaveBeenCalledOnce();
    await makeDue();
    await drainVerificationEmails(user.id, send);
    expect(send.mock.calls[1][0]).toEqual(first);
    expect((await jobs())[0]).toMatchObject({ status: "sent", attempts: 2 });
    expect(await tokens()).toHaveLength(1);
  });

  it("recovers unsent work and an unacknowledged provider acceptance in a new process", async () => {
    await queue(); // No request-time send took place.
    const before = (await tokens())[0];
    const accepted = await child("crash");
    expect((await jobs())[0]).toMatchObject({ status: "pending", attempts: 0 });
    const recovered = await child("recover");
    expect(recovered).toEqual(accepted); // Stable payload AND provider idempotency key.
    expect((await jobs())[0]).toMatchObject({ status: "sent", attempts: 1 });
    expect((await tokens())[0].token_hash).toBe(before.token_hash);
  }, 60_000);

  it("prevents concurrent workers from sending the same job", async () => {
    await queue();
    let entered!: () => void, release!: () => void;
    const waiting = new Promise<void>(resolve => { entered = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    send.mockImplementationOnce(async () => {
      entered();
      await gate;
      return { success: true, id: "accepted" };
    });
    const first = drainVerificationEmails(user.id, send);
    await waiting;
    try {
      await drainVerificationEmails(user.id, send);
      expect(send).toHaveBeenCalledOnce();
    } finally { release(); await first; }
    expect((await jobs())[0].status).toBe("sent");
  });

  it.each(["verified", "used", "expired", "email_changed", "inactive", "deleted", "secret_rotated"])(
    "does not send a stale link after %s", async change => {
      await queue();
      if (change === "verified") await db.update(usersTable).set({ email_verified: true }).where(eq(usersTable.id, user.id));
      if (change === "email_changed") await db.update(usersTable).set({ email: `changed-${randomUUID()}@example.invalid` }).where(eq(usersTable.id, user.id));
      if (change === "inactive") await db.update(usersTable).set({ is_active: false }).where(eq(usersTable.id, user.id));
      if (change === "deleted") await db.update(usersTable).set({ deleted_at: new Date() }).where(eq(usersTable.id, user.id));
      if (change === "used") await db.update(emailVerificationTokensTable).set({ used_at: new Date() }).where(eq(emailVerificationTokensTable.user_id, user.id));
      if (change === "expired") await db.update(emailVerificationTokensTable).set({ expires_at: new Date(0) }).where(eq(emailVerificationTokensTable.user_id, user.id));
      if (change === "secret_rotated") vi.stubEnv("SESSION_SECRET", "fixture-rotated-secret");
      await drainVerificationEmails(user.id, send);
      expect(send).not.toHaveBeenCalled();
      expect((await jobs())[0].status).toBe(change === "expired" ? "expired" : "cancelled");
      vi.unstubAllEnvs();
    },
  );

  it("rotates resend atomically, invalidates old queued links, and keeps verification single-use", async () => {
    await queue();
    await drainVerificationEmails(user.id, send);
    const oldToken = rawToken();
    const oldJob = (await jobs())[0].id;
    vi.stubEnv("DEVELOPMENT_OUTBOUND_MESSAGING", "0"); // Keep route-time kick dormant.
    await request(app).post("/api/auth/resend-verification").send({ email: ` ${user.email.toUpperCase()} `, tenantSlug: slug }).expect(200, { ok: true });
    expect(await jobs()).toHaveLength(1);
    expect((await jobs())[0].id).not.toBe(oldJob);
    await request(app).post("/api/auth/verify-email").send({ token: oldToken }).expect(400);
    vi.stubEnv("DEVELOPMENT_OUTBOUND_MESSAGING", "1");
    await drainVerificationEmails(user.id, send);
    const token = rawToken();
    expect(token).not.toBe(oldToken);
    await request(app).post("/api/auth/verify-email").send({ token }).expect(200, { ok: true, tenantSlug: slug });
    await request(app).post("/api/auth/verify-email").send({ token }).expect(400);
    expect((await tokens())[0].used_at).toBeTruthy();
  }, 30_000);

  it("keeps resend non-enumerating for unknown, verified and mismatched workshops", async () => {
    vi.stubEnv("DEVELOPMENT_OUTBOUND_MESSAGING", "0");
    await request(app).post("/api/auth/resend-verification").send({ email: user.email, tenantSlug: "wrong-shop" }).expect(200, { ok: true });
    await request(app).post("/api/auth/resend-verification").send({ email: `${randomUUID()}@example.invalid` }).expect(200, { ok: true });
    await db.update(usersTable).set({ email_verified: true }).where(eq(usersTable.id, user.id));
    await request(app).post("/api/auth/resend-verification").send({ email: user.email }).expect(200, { ok: true });
    expect(await jobs()).toHaveLength(0);
    expect(mail.send).not.toHaveBeenCalled();
  });

  it("preserves an existing link if replacement fails before commit", async () => {
    await queue();
    const original = (await tokens())[0].token_hash;
    await expect(db.transaction(async tx => {
      await queue(tx);
      throw new Error("failed commit");
    })).rejects.toThrow("failed commit");
    expect((await tokens())[0].token_hash).toBe(original);
    expect(await jobs()).toHaveLength(1);
  });

  it("keeps preview automation off and isolates production jobs from preview sends", async () => {
    const interval = vi.spyOn(globalThis, "setInterval");
    startVerificationEmailWorker();
    expect(interval).not.toHaveBeenCalled();
    interval.mockRestore();
    await queue();
    vi.stubEnv("DEVELOPMENT_OUTBOUND_MESSAGING", "0");
    await drainVerificationEmails(user.id, send);
    expect(send).not.toHaveBeenCalled();
    vi.stubEnv("DEVELOPMENT_OUTBOUND_MESSAGING", "1");
    await db.update(verificationEmailDeliveriesTable).set({ environment: "production" }).where(eq(verificationEmailDeliveriesTable.user_id, user.id));
    await drainVerificationEmails(user.id, send);
    expect(send).not.toHaveBeenCalled();
  });
});
