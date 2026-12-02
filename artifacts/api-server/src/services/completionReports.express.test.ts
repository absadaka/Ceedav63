import { describe, it, expect, vi } from "vitest";
vi.mock("@workspace/db", () => ({ pool: {} }));
vi.mock("../lib/workTimer.js", () => ({ updateWorkTimer: vi.fn() }));
vi.mock("./quotationRevision.js", () => ({ quotationItemsMatch: vi.fn() }));
import { contextAndDefaults, envelope, loadReport, mergeExpressInspectionItems } from "./completionReports";
import { expressReportBody, type ReportBody } from "../lib/completionReportSchema";

const actor = { id: "owner", tenantId: "tenant", role: "owner", name: "Owner" };
const body: ReportBody = { tasks: [{ id: "t1", source_id: "source1", description: "Existing service", status: "completed", reason: "" }],
  parts: [{ id: "p1", source_id: "source2", name: "Existing material", quantity: 2, unit: "litres", status: "installed" }],
  inspections: [], findings: [], photos: [], comments: "Preserve my comments" };
const defaults: ReportBody = { ...body, tasks: [...body.tasks, { id: "t2", source_id: "source3", description: "New service", status: "not_completed", reason: "" }],
  parts: [...body.parts, { id: "p2", source_id: "source4", name: "New material", quantity: 1, unit: "", status: "not_installed" }] };

describe("Express report source synchronization", () => {
  it("appends new service and material sources without changing entered work", () => {
    const input = structuredClone(body);
    const merged = mergeExpressInspectionItems(input, defaults);
    expect(merged.added).toBe(2);
    expect(merged.body.tasks[0]).toEqual(body.tasks[0]);
    expect(merged.body.parts[0]).toEqual(body.parts[0]);
    expect(merged.body.comments).toBe(body.comments);
    expect(merged.body.tasks[1].status).toBe("not_completed");
    expect(mergeExpressInspectionItems(merged.body, defaults).added).toBe(0);
    expect(input).toEqual(body);
  });
  function tx() {
    return { query: vi.fn(async (sql: string) => {
      if (sql.startsWith("SELECT c.id")) return { rows: [{ workshop_name: "Workshop" }] };
      if (sql.startsWith("SELECT p.id,p.description")) return { rows: [
        { id: "source1", description: "Existing service", qty: "1", type: "service" },
        { id: "source2", description: "Existing material", qty: "2", type: "part" },
        { id: "source3", description: "New service", qty: "1", type: "labour" },
        { id: "source4", description: "New material", qty: "1", type: "part" },
      ] };
      return { rows: [] };
    }) };
  }
  it.each(["draft", "rejected"])("persists new source items once in a %s report with a new revision and audit", async status => {
    const client = tx();
    const report = { id: "report", revision: 5, version: 1, status, context: { job_type: "express_job" }, body: structuredClone(body) };
    const result = await envelope(client, actor, { id: "job", type: "express_job", status: "on_hold" }, report);
    expect(result.report.body.tasks).toHaveLength(2);
    expect(result.report.body.parts).toHaveLength(2);
    expect(result.report.revision).toBe(6);
    expect(client.query.mock.calls.filter(([sql]) => sql.startsWith("UPDATE job_reports"))).toHaveLength(1);
    expect(client.query.mock.calls.some(([sql]) => sql.startsWith("INSERT INTO job_report_history"))).toBe(true);
    await envelope(client, actor, { id: "job", type: "express_job", status: "on_hold" }, result.report);
    expect(client.query.mock.calls.filter(([sql]) => sql.startsWith("UPDATE job_reports"))).toHaveLength(1);
  });
  it.each(["submitted", "approved"])("never rewrites a %s version when Inspection gains items", async status => {
    const client = tx();
    const report = { id: "report", revision: 5, status, context: { job_type: "express_job" }, body: structuredClone(body) };
    const result = await envelope(client, actor, { id: "job", type: "express_job", status: "completed" }, report);
    expect(result.report.body.tasks).toHaveLength(1);
    expect(result.report.revision).toBe(5);
    expect(result.defaults.tasks).toHaveLength(2);
    expect(client.query.mock.calls.some(([sql]) => sql.startsWith("UPDATE job_reports"))).toBe(false);
    expect(report.body).toEqual(body);
  });
  it("keeps ordinary Job Cards unchanged", async () => {
    const client = tx();
    const report = { id: "report", revision: 5, status: "draft", context: { job_type: "service_job" }, body: structuredClone(body) };
    const result = await envelope(client, actor, { id: "job", type: "service_job", status: "in_progress" }, report);
    expect(result.report.body).toEqual(body);
    expect(client.query.mock.calls.some(([sql]) => sql.startsWith("UPDATE job_reports"))).toBe(false);
  });
  it("creates Express defaults without the inspection checklist", async () => {
    expect((await contextAndDefaults(tx(), actor, { id: "job", type: "express_job" })).defaults.inspections).toEqual([]);
    expect((await contextAndDefaults(tx(), actor, { id: "job", type: "service_job" })).defaults.inspections.length).toBeGreaterThan(0);
  });
  it("hides Express-only sections without deleting existing content", () => {
    const original = { ...body, visibility: { comments: true, photos: true } };
    expect(expressReportBody(original, "express_job").visibility).toEqual({ comments: true, inspections: false, findings: false, photos: false });
    expect(original.visibility.photos).toBe(true);
    expect(expressReportBody(original, "service_job")).toBe(original);
  });
  it("normalizes older Express reports before actions and customer summaries without rewriting stored content", async () => {
    const report = { id: "report", job_id: "job", status: "approved", body: structuredClone(body) };
    const client = { query: vi.fn(async (sql: string) => {
      if (sql.startsWith("SELECT job_id")) return { rows: [{ job_id: "job" }] };
      if (sql.startsWith("SELECT j.*")) return { rows: [{ id: "job", type: "express_job", technician_id: "tech" }] };
      if (sql.startsWith("SELECT * FROM job_reports")) return { rows: [report] };
      return { rows: [] };
    }) };
    const loaded = await loadReport(client, actor, "report");
    expect(loaded.report.body.visibility).toEqual({ inspections: false, findings: false, photos: false });
    expect(client.query.mock.calls.some(([sql]) => sql.startsWith("UPDATE"))).toBe(false);
  });
});
