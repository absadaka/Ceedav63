import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool, tenantsTable, tenantSettingsTable, jobsTable, jobNotesTable, customerMessagesTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";

// Exercise persistence and concurrency with synthetic development fixtures, never providers.
vi.mock("../middleware/rateLimit.js", () => ({ tokenAttemptLimiter: (_req: unknown, _res: unknown, next: () => void) => next() }));
import feedbackRouter from "./deliveryFeedback.js";
import alertsRouter from "./deliveryFeedbackAlerts.js";
import settingsRouter from "./settings.js";
import { createDeliveryFeedbackToken } from "../lib/deliveryFeedback.js";
import { queueDeliveryFeedbackAlert } from "../services/deliveryFeedbackAlerts.js";

const run = process.env.RUN_DELIVERY_INTEGRATION === "1" ? describe : describe.skip;
run("workshop-only experience alerts", () => {
  const tenantIds: string[] = [];
  let tenantId: string;
  let tenantSlug: string;
  let otherId: string;
  let seq = 0;
  const app = express();
  app.use(express.json(), express.urlencoded({ extended: false }));
  app.use((req: any, _res, next) => { req.log = { error: vi.fn() }; next(); });
  app.use("/api", feedbackRouter);
  // Membership fixture: user belongs to exactly one synthetic workshop.
  app.use((req: any, _res, next) => {
    if (req.get("x-fixture-role") !== "anonymous") req.user = {
      id: randomUUID(), tenantId: req.get("x-fixture-other") ? otherId : tenantId,
      role: req.get("x-fixture-role") ?? "owner",
    };
    next();
  });
  app.use("/api", alertsRouter, settingsRouter);
  beforeAll(async () => {
    if (databaseConnectionConfig().environment !== "development") throw new Error("Synthetic development fixtures only");
    for (let i = 0; i < 2; i++) {
      const [tenant] = await db.insert(tenantsTable).values({
        slug: `feedback-alert-${randomUUID()}`, name: "Synthetic Alert Workshop", status: "active",
      }).returning();
      tenantIds.push(tenant.id);
      if (i === 0) tenantSlug = tenant.slug;
      await db.insert(tenantSettingsTable).values({ tenant_id: tenant.id, notifications: {} });
    }
    [tenantId, otherId] = tenantIds;
  });
  afterAll(async () => {
    if (tenantIds.length) await db.delete(tenantsTable).where(inArray(tenantsTable.id, tenantIds));
    await pool.end();
  });
  const config = (enabled: boolean, threshold = 2) => request(app).patch("/api/settings/feedback-alerts").send({ enabled, threshold });
  const list = () => request(app).get("/api/delivery-feedback-alerts");
  async function makeJob(type = "service_job") {
    const [job] = await db.insert(jobsTable).values({
      tenant_id: tenantId, seq: ++seq, ref: `ALERT-${seq}`, type, status: "delivered",
    }).returning();
    const handoverAt = new Date().toISOString();
    const signed = JSON.stringify({ version: 1, signature: "/synthetic", rating: 5, feedback: "Signed at collection", recordedAt: handoverAt });
    await db.insert(jobNotesTable).values({ job_id: job.id, tenant_id: tenantId, type: "delivery_handover", note: signed });
    return { ...job, signed, token: createDeliveryFeedbackToken(job.id, tenantId, handoverAt) };
  }
  const submit = (job: { token: string }, rating: number) =>
    request(app).post("/api/delivery-feedback").type("form").send({ token: job.token, rating, feedback: "Synthetic email feedback" });
  const notes = (id: string, type: string) => db.select().from(jobNotesTable)
    .where(and(eq(jobNotesTable.job_id, id), eq(jobNotesTable.type, type)));

  it("defaults off and does not backfill old feedback when enabled", async () => {
    const job = await makeJob();
    await submit(job, 1).expect(200);
    expect(await notes(job.id, "delivery_feedback_alert")).toHaveLength(0);
    await config(true).expect(200);
    await submit(job, 1).expect(200);
    expect(await notes(job.id, "delivery_feedback_alert")).toHaveLength(0);
  });
  it("validates thresholds and booleans, persists configuration, and keeps customer settings separate", async () => {
    for (const threshold of [0, 6, 1.5, "2", null]) await request(app).patch("/api/settings/feedback-alerts").send({ enabled: true, threshold }).expect(400);
    await request(app).patch("/api/settings/feedback-alerts").send({ enabled: "false", threshold: 2 }).expect(400);
    await config(true, 3).expect(200);
    // Existing customer comms save must not erase independent internal settings.
    await request(app).patch(`/api/settings/comms?tenant=${tenantSlug}`).send({ notifications: { delivery_thank_you: { email: false } } }).expect(200);
    const [row] = await db.select().from(tenantSettingsTable).where(eq(tenantSettingsTable.tenant_id, tenantId));
    expect((row.notifications as any).feedback_alert).toEqual({ enabled: true, threshold: 3 });
    expect((row.notifications as any).delivery_thank_you).toEqual({ email: false });
    await config(false, 4).expect(200);
    const [updated] = await db.select().from(tenantSettingsTable).where(eq(tenantSettingsTable.tenant_id, tenantId));
    expect((updated.notifications as any).delivery_thank_you).toEqual({ email: false });
  });
  it("alerts once at the inclusive boundary for Job Cards and Express despite concurrent retries", async () => {
    await config(true, 2).expect(200);
    for (const type of ["service_job", "express_job"]) {
      const job = await makeJob(type);
      await request(app).get("/api/delivery-feedback").query({ token: job.token }).expect(200);
      expect(await notes(job.id, "delivery_feedback_alert")).toHaveLength(0);
      await Promise.all(Array.from({ length: 4 }, () => submit(job, 2).expect(200)));
      expect(await notes(job.id, "delivery_feedback")).toHaveLength(1);
      const alerts = await notes(job.id, "delivery_feedback_alert");
      expect(alerts).toHaveLength(1);
      const result = await list().expect(200);
      expect(result.body.alerts).toContainEqual(expect.objectContaining({ id: alerts[0].id, jobId: job.id, jobType: type, rating: 2 }));
      expect((await notes(job.id, "delivery_handover"))[0].note).toBe(job.signed);
      await request(app).patch(`/api/delivery-feedback-alerts/${alerts[0].id}/read`).send({ tenant: tenantSlug }).expect(200);
      await request(app).patch(`/api/delivery-feedback-alerts/${alerts[0].id}/read`).send({ tenant: tenantSlug }).expect(200);
      await submit(job, 1).expect(200);
      expect(await notes(job.id, "delivery_feedback_alert")).toHaveLength(0);
      expect(await notes(job.id, "delivery_feedback_alert_read")).toHaveLength(1);
    }
  });
  it("respects opt-out, changed thresholds and ratings above the threshold", async () => {
    await config(false, 5).expect(200);
    const off = await makeJob(); await submit(off, 1).expect(200);
    expect(await notes(off.id, "delivery_feedback_alert")).toHaveLength(0);
    await config(true, 1).expect(200);
    const high = await makeJob(); await submit(high, 2).expect(200);
    expect(await notes(high.id, "delivery_feedback_alert")).toHaveLength(0);
    const low = await makeJob(); await submit(low, 1).expect(200);
    expect(await notes(low.id, "delivery_feedback_alert")).toHaveLength(1);
    // Submission does not queue any customer follow-up.
    expect(await db.select().from(customerMessagesTable).where(eq(customerMessagesTable.tenant_id, tenantId))).toHaveLength(0);
  });
  it("keeps alerts and read actions inside the authenticated workshop and manager roles", async () => {
    const result = await list().expect(200);
    const id = result.body.alerts[0].id;
    const other = await request(app).get(`/api/delivery-feedback-alerts?tenant=${tenantId}`).set("x-fixture-other", "1").expect(200);
    expect(other.body).toEqual({ unread: 0, alerts: [] });
    await request(app).patch(`/api/delivery-feedback-alerts/${id}/read`).send({ tenant: tenantSlug }).set("x-fixture-other", "1").expect(404);
    for (const role of ["anonymous", "technician", "cashier", "advisor"]) {
      await list().set("x-fixture-role", role).expect(403);
      await request(app).patch(`/api/delivery-feedback-alerts/${id}/read`).set("x-fixture-role", role).expect(403);
      await config(false).set("x-fixture-role", role).expect(403);
    }
    await list().set("x-fixture-role", "admin").expect(200);
    await request(app).patch("/api/delivery-feedback-alerts/not-a-uuid/read").expect(400);
  });
  it("rolls back alert persistence with the feedback transaction", async () => {
    const job = await makeJob();
    await expect(db.transaction(async tx => {
      await queueDeliveryFeedbackAlert(tx, tenantId, job.id, { rating: 1, submittedAt: new Date().toISOString() });
      throw new Error("Synthetic rollback");
    })).rejects.toThrow("Synthetic rollback");
    expect(await notes(job.id, "delivery_feedback_alert")).toHaveLength(0);
  });
});
