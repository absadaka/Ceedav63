import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { inArray } from "drizzle-orm";
import { db, pool, tenantsTable, jobsTable, jobNotesTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import router from "./customerSatisfaction.js";

const run = process.env.RUN_SATISFACTION_INTEGRATION === "1" ? describe : describe.skip;
run("workshop satisfaction endpoint with isolated synthetic records", () => {
  const tenants: string[] = [];
  let ownJob: string;
  let expressJob: string;
  let seq = 0;
  const app = express();
  app.use((req: any, _res, next) => {
    req.log = { error: vi.fn() };
    // Test-only identity injection; the production route runs after tenantMiddleware.
    if (req.headers["x-test-role"]) req.user = {
      role: req.headers["x-test-role"], tenantId: tenants[0],
    };
    next();
  });
  app.use("/api", router);
  const get = (query = "", role = "owner") =>
    request(app).get(`/api/customer-satisfaction${query}`).set("x-test-role", role);
  const record = (rating: number) => JSON.stringify({
    rating, feedback: "Synthetic private comment",
    submittedAt: "2026-12-05T12:00:00.000Z", handoverAt: "2026-12-04T12:00:00.000Z",
  });
  async function job(tenantId: string, type = "service_job", status: "delivered" | "invoiced" = "delivered") {
    const n = ++seq;
    const [created] = await db.insert(jobsTable).values({
      tenant_id: tenantId, seq: n, ref: `SAT-FIX-${n}`, type, status,
    }).returning();
    return created.id;
  }
  async function note(jobId: string, tenantId: string, rating: number, date: string, type = "delivery_feedback", raw?: string) {
    await db.insert(jobNotesTable).values({
      job_id: jobId, tenant_id: tenantId, type, note: raw ?? record(rating), created_at: new Date(date),
    });
  }
  beforeAll(async () => {
    if (databaseConnectionConfig().environment !== "development") throw new Error("Synthetic development fixtures only");
    for (let i = 0; i < 2; i++) {
      const [tenant] = await db.insert(tenantsTable).values({
        name: "Synthetic Satisfaction Fixture", slug: `satisfaction-fixture-${randomUUID()}`, status: "active",
      }).returning();
      tenants.push(tenant.id);
    }
    ownJob = await job(tenants[0]);
    expressJob = await job(tenants[0], "express_job");
    await note(ownJob, tenants[0], 1, "2026-12-05T00:00:00.000Z");
    await note(expressJob, tenants[0], 5, "2026-12-05T23:59:59.999Z");
    // Signed handover ratings deliberately disagree with later feedback.
    await note(ownJob, tenants[0], 5, "2026-12-05T12:00:00.000Z", "delivery_handover");
    const foreignJob = await job(tenants[1]);
    await note(foreignJob, tenants[1], 5, "2026-12-05T12:00:00.000Z");
    // Even a corrupt cross-tenant FK link must never leak.
    await note(foreignJob, tenants[0], 5, "2026-12-05T12:00:00.000Z");
    await note(await job(tenants[0], "service_job", "invoiced"), tenants[0], 5, "2026-12-05T12:00:00.000Z");
    await note(await job(tenants[0], "inspection"), tenants[0], 5, "2026-12-05T12:00:00.000Z");
    await note(await job(tenants[0]), tenants[0], 5, "2026-12-05T12:00:00.000Z", "delivery_feedback", "{invalid");
    await note(await job(tenants[0]), tenants[0], 2, "2026-12-06T00:00:00.000Z");
  });
  afterAll(async () => {
    if (tenants.length) await db.delete(tenantsTable).where(inArray(tenantsTable.id, tenants));
    await pool.end();
  });
  it("rejects missing sessions and all non-manager roles", async () => {
    await request(app).get("/api/customer-satisfaction").expect(401);
    for (const role of ["technician", "cashier", "service_advisor", "parts_manager", "receptionist", "platform_admin"]) {
      await get("", role).expect(403);
    }
  });
  it("only reads this workshop's post-delivery notes for Job Cards and Express", async () => {
    for (const role of ["owner", "admin"]) {
      const { body, headers } = await get("?from=2026-12-05&to=2026-12-05&tenant=another-workshop", role).expect(200);
      expect(headers["cache-control"]).toContain("no-store");
      expect(body.responseCount).toBe(2);
      expect(body.averageRating).toBe(3);
      expect(body.responses.map((r: any) => r.jobId)).toEqual([expressJob, ownJob]);
      expect(body.responses.map((r: any) => r.jobType)).toEqual(["express_job", "service_job"]);
      expect(Object.keys(body.responses[0]).sort()).toEqual(["feedback", "jobId", "jobRef", "jobType", "rating", "submittedAt"]);
    }
  });
  it("handles open ranges, inclusive UTC dates, empty dates and out-of-range pages", async () => {
    expect((await get("?from=2026-12-06").expect(200)).body.responseCount).toBe(1);
    expect((await get("?to=2026-12-05").expect(200)).body.responseCount).toBe(2);
    expect((await get("?to=2026-12-04").expect(200)).body).toMatchObject({ averageRating: null, responseCount: 0, responses: [] });
    expect((await get("?page=2").expect(200)).body).toMatchObject({ responseCount: 3, responses: [] });
    for (const query of ["?from=2026-02-30", "?from=2026-12-06&to=2026-12-05", "?page=0", "?page=1.1"]) {
      await get(query).expect(400);
    }
  });
});
