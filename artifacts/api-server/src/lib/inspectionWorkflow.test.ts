import { describe, expect, it } from "vitest";
import { inspectionWorkflow, manualInspectionActive, INSPECTION_OVERRIDE_PREFIX } from "./inspectionWorkflow";
const job = { type: "service_job", status: "on_hold" };
const entry = (from_status: string, to_status: string, note: string, created_at: string) => ({ from_status, to_status, note, created_at });
const forced = entry("on_hold", "on_hold", `${INSPECTION_OVERRIDE_PREFIX}Admin: Technician unavailable`, "2026-12-06T10:00:01Z");
describe("manager inspection waiting states", () => {
  it("waits for acceptance until an actual inspection timer starts", () => {
    expect(inspectionWorkflow(job, [], [])).toBe("awaiting_acceptance");
    expect(inspectionWorkflow(job, [], [{ notes: "Work started — automatic time log" }])).toBe("awaiting_acceptance");
    expect(inspectionWorkflow(job, [], [{ notes: "Inspection — technician inspection time", ended_at: null }])).toBe("in_progress");
  });
  it("unlocks manual inspection only for the current visit to Inspection", () => {
    expect(manualInspectionActive([forced])).toBe(true);
    expect(inspectionWorkflow(job, [forced], [])).toBe("manual");
    expect(manualInspectionActive([forced, entry("qc", "on_hold", "Return for inspection", "2026-12-06T10:02:00Z")])).toBe(false);
    expect(manualInspectionActive([entry("on_hold", "qc", "Submitted", "2026-12-06T10:02:00Z"), forced])).toBe(false);
  });
  it("recognizes submission and leaves Express unchanged", () => {
    expect(inspectionWorkflow({ ...job, status: "qc" }, [], [])).toBe("submitted");
    expect(inspectionWorkflow({ ...job, type: "express_job" }, [forced], [])).toBeNull();
    expect(inspectionWorkflow({ ...job, status: "in_progress" }, [forced], [])).toBeNull();
  });
});
