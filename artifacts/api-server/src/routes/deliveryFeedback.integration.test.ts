import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool, tenantsTable, usersTable, clientsTable, jobsTable, invoicesTable, jobNotesTable, customerMessagesTable, tenantSettingsTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";

// Real development DB, synthetic tenants only. Never contact a provider or upload signatures.
vi.mock("../services/outboundMessagingPolicy.js", () => ({ automatedMessagingEnabled: () => true, outboundMessagingEnabled: () => false }));
vi.mock("../services/customerEmails.js", async original => ({
  ...await original<typeof import("../services/customerEmails.js")>(),
  drainCustomerEmails: vi.fn().mockResolvedValue(undefined), notifyCustomerEvent: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../services/sms.js", async original => ({
  ...await original<typeof import("../services/sms.js")>(), sendWhatsApp: vi.fn(),
}));
vi.mock("../lib/jobHandover.js", async original => ({
  ...await original<typeof import("../lib/jobHandover.js")>(), saveHandoverSignature: vi.fn().mockResolvedValue("/objects/uploads/synthetic-signature"),
}));
import jobsRouter from "./jobs.js";
import feedbackRouter from "./deliveryFeedback.js";
import { createDeliveryFeedbackToken } from "../lib/deliveryFeedback.js";
import { queueDeliveryThankYou } from "../services/deliveryThankYou.js";

const run = process.env.RUN_DELIVERY_INTEGRATION === "1" ? describe : describe.skip;
run("signed delivery and feedback integration", () => {
  const ids: string[] = [];
  let tenant: typeof tenantsTable.$inferSelect;
  let owner: typeof usersTable.$inferSelect;
  let client: typeof clientsTable.$inferSelect;
  let seq = 0;
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  app.use((req: any, _res, next) => { req.log = { error: vi.fn(), warn: vi.fn() }; next(); });
  app.use("/api", feedbackRouter);
  app.use("/api/jobs", (req: any, _res, next) => {
    req.user = { id: owner.id, tenantId: tenant.id, role: "owner", name: "Fixture Owner" }; next();
  }, jobsRouter);
  beforeAll(async () => {
    if (databaseConnectionConfig().environment !== "development") throw new Error("Synthetic development fixtures only");
    [tenant] = await db.insert(tenantsTable).values({ slug: `delivery-fixture-${randomUUID()}`, name: "Delivery Fixture Workshop", status: "active" }).returning();
    ids.push(tenant.id);
    [owner] = await db.insert(usersTable).values({ tenant_id: tenant.id, name: "Fixture Owner", email: `${randomUUID()}@example.invalid`, role: "owner" }).returning();
    [client] = await db.insert(clientsTable).values({ tenant_id: tenant.id, name: "Fixture Customer", email: `${randomUUID()}@example.invalid` }).returning();
    await db.insert(tenantSettingsTable).values({ tenant_id: tenant.id, social_instagram: "https://instagram.com/fixture_workshop" });
  });
  afterAll(async () => {
    if (ids.length) await db.delete(tenantsTable).where(inArray(tenantsTable.id, ids));
    await pool.end();
  });
  async function makeJob(type = "service_job", paid = true) {
    const n = ++seq;
    const [job] = await db.insert(jobsTable).values({
      tenant_id: tenant.id, seq: n, ref: `FIX-${n}`, type, status: "invoiced", client_id: client.id,
    }).returning();
    await db.insert(invoicesTable).values({
      tenant_id: tenant.id, seq: n, ref: `FIX-INV-${n}`, job_id: job.id, client_id: client.id,
      status: paid ? "paid" : "sent", total: paid ? "0.00" : "100.00", paid_amount: "0.00",
    });
    return job;
  }
  const signature = `data:image/png;base64,${Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(220, 1)]).toString("base64")}`;
  const payload = { status: "delivered", expected_status: "invoiced", handover: { conditionConfirmed: true, keysReturned: true, rating: 5, feedback: "At collection", signature } };
  const messages = (jobId: string) => db.select().from(customerMessagesTable)
    .where(and(eq(customerMessagesTable.related_id, jobId), eq(customerMessagesTable.event, "delivery_thank_you")));
  const notes = (jobId: string, type: string) => db.select().from(jobNotesTable)
    .where(and(eq(jobNotesTable.job_id, jobId), eq(jobNotesTable.type, type)));

  it("commits one email with a signed Job Card or Express delivery and deduplicates retries", async () => {
    for (const type of ["service_job", "express_job"]) {
      const job = await makeJob(type);
      await request(app).post(`/api/jobs/${job.id}/status?tenant=${tenant.slug}`).send(payload).expect(200);
      const queued = await messages(job.id);
      expect(queued).toHaveLength(1);
      expect(queued[0].status).toBe("queued");
      expect(queued[0].body).toContain("instagram.com/fixture_workshop");
      expect(queued[0].body).toContain("/api/delivery-feedback?token=");
      const signed = JSON.parse((await notes(job.id, "delivery_handover"))[0].note);
      await db.transaction(tx => queueDeliveryThankYou(tx, job.id, tenant.id, signed.recordedAt));
      expect(await messages(job.id)).toHaveLength(1);
      expect(signed.rating).toBe(5);
    }
  });
  it("does not email when payment or signature is missing", async () => {
    const unpaid = await makeJob("service_job", false);
    await request(app).post(`/api/jobs/${unpaid.id}/status?tenant=${tenant.slug}`).send(payload).expect(409);
    expect(await messages(unpaid.id)).toHaveLength(0);
    const unsigned = await makeJob();
    await request(app).post(`/api/jobs/${unsigned.id}/status?tenant=${tenant.slug}`).send({ ...payload, handover: undefined }).expect(400);
    expect(await messages(unsigned.id)).toHaveLength(0);
  });
  it("respects the workshop email switch without blocking delivery", async () => {
    await db.update(tenantSettingsTable).set({ notifications: { delivery_thank_you: { email: false } } }).where(eq(tenantSettingsTable.tenant_id, tenant.id));
    const job = await makeJob();
    await request(app).post(`/api/jobs/${job.id}/status?tenant=${tenant.slug}`).send(payload).expect(200);
    expect(await messages(job.id)).toHaveLength(0);
    await db.update(tenantSettingsTable).set({ notifications: {} }).where(eq(tenantSettingsTable.tenant_id, tenant.id));
  });
  it("rolls back the queue with its delivery transaction", async () => {
    const job = await makeJob();
    await expect(db.transaction(async tx => {
      await tx.update(jobsTable).set({ status: "delivered" }).where(eq(jobsTable.id, job.id));
      const handoverAt = new Date().toISOString();
      await tx.insert(jobNotesTable).values({ tenant_id: tenant.id, job_id: job.id, type: "delivery_handover", note: JSON.stringify({ version: 1, signature: "/synthetic", recordedAt: handoverAt }) });
      await queueDeliveryThankYou(tx, job.id, tenant.id, handoverAt);
      throw new Error("Synthetic rollback");
    })).rejects.toThrow("Synthetic rollback");
    expect(await messages(job.id)).toHaveLength(0);
    expect(await notes(job.id, "delivery_handover")).toHaveLength(0);
  });
  it("never records a rating on GET, validates POST and preserves the signed handover", async () => {
    const job = await makeJob();
    await request(app).post(`/api/jobs/${job.id}/status?tenant=${tenant.slug}`).send(payload).expect(200);
    const signed = (await notes(job.id, "delivery_handover"))[0].note;
    const token = createDeliveryFeedbackToken(job.id, tenant.id, JSON.parse(signed).recordedAt);
    const form = await request(app).get("/api/delivery-feedback").query({ token }).expect(200);
    expect(form.text).toContain('name="rating"');
    expect(form.headers["referrer-policy"]).toBe("no-referrer");
    expect(await notes(job.id, "delivery_feedback")).toHaveLength(0);
    await request(app).post("/api/delivery-feedback").type("form").send({ token, rating: 6 }).expect(400);
    await request(app).post("/api/delivery-feedback").type("form").send({ token, rating: 2, feedback: "Overall experience comments" }).expect(200);
    // Refresh/repeated submission cannot overwrite the original feedback.
    await request(app).post("/api/delivery-feedback").type("form").send({ token, rating: 5 }).expect(200);
    const saved = await notes(job.id, "delivery_feedback");
    expect(saved).toHaveLength(1);
    expect(JSON.parse(saved[0].note)).toMatchObject({ rating: 2, feedback: "Overall experience comments" });
    expect((await notes(job.id, "delivery_handover"))[0].note).toBe(signed);
  });
  it("rejects different tenant identities and stale signed deliveries", async () => {
    const job = await makeJob();
    await request(app).post(`/api/jobs/${job.id}/status?tenant=${tenant.slug}`).send(payload).expect(200);
    const at = JSON.parse((await notes(job.id, "delivery_handover"))[0].note).recordedAt;
    await request(app).get("/api/delivery-feedback").query({ token: createDeliveryFeedbackToken(job.id, randomUUID(), at) }).expect(404);
    await request(app).get("/api/delivery-feedback").query({ token: createDeliveryFeedbackToken(job.id, tenant.id, "2000-01-01T00:00:00.000Z") }).expect(404);
  });
});
