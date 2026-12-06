import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, pool, tenantsTable, usersTable, jobsTable, jobNotesTable, quotationsTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import { logger } from "../lib/logger.js";
import { quotationInspectionNotes } from "../services/inspectionSummary.js";

vi.mock("../services/reportSummary.js", () => ({ summarizeInspection: vi.fn() }));
import { summarizeInspection } from "../services/reportSummary.js";
import router from "./index.js";

const run = process.env.RUN_INSPECTION_SUMMARY_INTEGRATION === "1" ? describe : describe.skip;
run("inspection summaries persist safely from inspection to quotation", () => {
  const tenantId = randomUUID(), otherTenantId = randomUUID();
  let admin: any, tech: any, stranger: any, advisor: any, job: any, manual: any, other: any;
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    const actor = req.get("x-fixture-role") === "admin" ? admin : req.get("x-fixture-role") === "stranger" ? stranger : req.get("x-fixture-role") === "advisor" ? advisor : tech;
    req.user = { id: actor.id, role: actor.role, name: actor.name, tenantId };
    req.tenant = { id: tenantId, slug: `summary-${tenantId}` }; req.log = logger;
    next();
  });
  app.use(router);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(err.name === "ZodError" ? 400 : err.status ?? 500).json({ error: err.message }));
  const adminCall = (method: "get" | "post" | "put", path: string) => request(app)[method](`${path}?tenant=summary-${tenantId}`).set("x-fixture-role", "admin");
  beforeAll(async () => {
    expect(databaseConnectionConfig().environment).toBe("development");
    await db.insert(tenantsTable).values([
      { id: tenantId, name: "Inspection summary fixture", slug: `summary-${tenantId}` },
      { id: otherTenantId, name: "Other summary fixture", slug: `summary-${otherTenantId}` },
    ]);
    [admin, tech, stranger, advisor] = await db.insert(usersTable).values(["admin", "technician", "technician", "service_advisor"].map((role, index) => ({
      tenant_id: tenantId, role: role as any, name: `Summary fixture ${index}`, email: `${randomUUID()}@example.invalid`,
    }))).returning();
    [job, manual] = await db.insert(jobsTable).values([1, 2].map(seq => ({
      tenant_id: tenantId, seq, ref: `JC-SUMMARY-${seq}`, status: "on_hold" as const, type: "service_job" as const, technician_id: tech.id, bay: "Fixture",
    }))).returning();
    [other] = await db.insert(jobsTable).values({ tenant_id: otherTenantId, seq: 1, ref: "JC-OTHER", status: "on_hold", type: "service_job" }).returning();
  });
  afterAll(async () => {
    await db.delete(tenantsTable).where(eq(tenantsTable.id, tenantId));
    await db.delete(tenantsTable).where(eq(tenantsTable.id, otherTenantId));
    await pool.end();
  });
  it("checks role, tenant, technician assignment and manual takeover before drafting or saving", async () => {
    await adminCall("put", `/jobs/${manual.id}/inspection-summary`).send({ summary: "Too early" }).expect(409);
    await request(app).put(`/jobs/${manual.id}/inspection-summary`).set("x-fixture-role", "advisor").send({ summary: "No" }).expect(403);
    await request(app).put(`/jobs/${manual.id}/inspection-summary`).set("x-fixture-role", "stranger").send({ summary: "No" }).expect(403);
    await adminCall("put", `/jobs/${other.id}/inspection-summary`).send({ summary: "No" }).expect(404);
    await request(app).post(`/jobs/${job.id}/inspection-summary/ai`).send({}).expect(409);
    expect(summarizeInspection).not.toHaveBeenCalled();
  });
  it("drafts without saving, saves the technician's edited submission, and copies it into quotation Notes", async () => {
    await request(app).post(`/jobs/${job.id}/inspection/start`).send({ expected_status: "on_hold" }).expect(201);
    await request(app).post(`/jobs/${job.id}/parts`).send({ description: "Front brake pads", qty: 1 }).expect(201);
    vi.mocked(summarizeInspection).mockResolvedValueOnce("Inspection indicates front brake pads require replacement.");
    const draft = await request(app).post(`/jobs/${job.id}/inspection-summary/ai`).send({ findings: "Front pads worn" }).expect(200);
    expect(draft.body.summary).toContain("require replacement");
    expect(await db.select().from(jobNotesTable).where(and(eq(jobNotesTable.job_id, job.id), eq(jobNotesTable.type, "inspection_summary")))).toHaveLength(0);
    const call = vi.mocked(summarizeInspection).mock.calls.at(-1)!;
    expect(call[0]).toEqual([{ description: "Front brake pads", qty: "1.00" }]);
    expect(call[2]).toContain("Front pads worn");
    await request(app).post(`/jobs/${job.id}/inspection/submit`).send({
      findings: "Reviewed: Front brake pads are worn; replacement is recommended.", estimated_hours: 1.5, expected_status: "on_hold",
    }).expect(200);
    const detail = await adminCall("get", `/jobs/${job.id}`).expect(200);
    expect(detail.body.inspectionSummary).toBe("Reviewed: Front brake pads are worn; replacement is recommended.");
    expect(detail.body.techNotes.some((note: any) => note.note === detail.body.inspectionSummary)).toBe(true);
    expect(detail.body.quotation.notes).toContain(detail.body.inspectionSummary);
    expect(detail.body.quotation.notes).not.toContain("Inspection indicates");
    await request(app).put(`/jobs/${job.id}/inspection-summary`).send({ summary: "Late technician edit" }).expect(409);
  });
  it("preserves unrelated quotation notes, updates only the summary block, and saves immutable versions once", async () => {
    const [linked] = await db.select().from(jobsTable).where(eq(jobsTable.id, job.id));
    const [quote] = await db.select().from(quotationsTable).where(eq(quotationsTable.id, linked.quotation_id!));
    await db.update(quotationsTable).set({ notes: `Customer warranty instructions.\n\n${quote.notes}\n\nKeep removed parts.` }).where(eq(quotationsTable.id, quote.id));
    await adminCall("put", `/jobs/${job.id}/inspection-summary`).send({ summary: "Final reviewed inspection recommendation." }).expect(200);
    await adminCall("put", `/jobs/${job.id}/inspection-summary`).send({ summary: "Final reviewed inspection recommendation." }).expect(200);
    const detail = await adminCall("get", `/jobs/${job.id}`).expect(200);
    expect(detail.body.quotation.notes).toBe("Customer warranty instructions.\n\nInspection summary:\nFinal reviewed inspection recommendation.\n\nKeep removed parts.");
    const versions = await db.select().from(jobNotesTable).where(and(eq(jobNotesTable.job_id, job.id), eq(jobNotesTable.type, "inspection_summary")));
    expect(versions).toHaveLength(2);
    expect(versions.find(v => v.note.startsWith("Final"))?.created_by).toBe(admin.id);
    await db.update(quotationsTable).set({ status: "approved", approved_at: new Date() }).where(eq(quotationsTable.id, quote.id));
    await adminCall("put", `/jobs/${job.id}/inspection-summary`).send({ summary: "Cannot silently change consent" }).expect(409);
    await adminCall("post", `/jobs/${job.id}/inspection-summary/ai`).send({}).expect(409);
  });
  it("copies a saved manual inspection note into the quotation created later and rejects blank or failed drafts", async () => {
    await adminCall("post", `/jobs/${manual.id}/inspection/override`).send({ confirmed: true, reason: "Fixture takeover" }).expect(200);
    await adminCall("put", `/jobs/${manual.id}/inspection-summary`).send({ summary: " " }).expect(400);
    await adminCall("post", `/jobs/${manual.id}/inspection-summary/ai`).send({}).expect(400);
    await adminCall("post", `/jobs/${manual.id}/parts`).send({ description: "Air filter", qty: "1", unit_price: "50" }).expect(201);
    vi.mocked(summarizeInspection).mockRejectedValueOnce(Object.assign(new Error("AI temporarily unavailable"), { status: 503 }));
    await adminCall("post", `/jobs/${manual.id}/inspection-summary/ai`).send({ findings: "Air filter dirty" }).expect(503);
    await adminCall("put", `/jobs/${manual.id}/inspection-summary`).send({ summary: "Air filter replacement is recommended." }).expect(200);
    const before = await adminCall("get", `/jobs/${manual.id}`).expect(200);
    expect(before.body.quotation).toBeNull();
    const moved = await adminCall("post", `/jobs/${manual.id}/status`).send({ status: "qc", expected_status: "on_hold" }).expect(200);
    expect(moved.body.quotation.notes).toBe("Inspection summary:\nAir filter replacement is recommended.");
  });
});

describe("inspection quotation note merge", () => {
  it("retains hand-edited text and does not duplicate a current summary", () => {
    expect(quotationInspectionNotes("Existing customer notes", "New recommendation")).toBe("Existing customer notes\n\nInspection summary:\nNew recommendation");
    expect(quotationInspectionNotes("Inspection summary:\nSame", "Same")).toBe("Inspection summary:\nSame");
    expect(quotationInspectionNotes("Hand-edited note", "New", "Old")).toBe("Hand-edited note\n\nInspection summary:\nNew");
  });
});
