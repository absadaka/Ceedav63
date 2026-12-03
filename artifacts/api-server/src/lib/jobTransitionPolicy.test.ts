import { describe, it, expect } from "vitest";
import { isBackwardMove, requireComeback, requireStageTransition, parseComebackLink } from "./jobTransitionPolicy";

const backward = { from: "completed", to: "on_hold", type: "service_job", role: "service_advisor", invoiced: false };
describe("job stage audit and closed-job policy", () => {
  it.each(["new","on_hold","qc","in_progress","waiting_parts","invoiced","paid"])("keeps removed stage %s out of Express Jobs", to => {
    expect(()=>requireStageTransition({...backward,type:"express_job",from:"waiting",to,role:"owner"})).toThrow("Express uses");
  });
  it.each([["waiting","completed"],["on_hold","completed"],["completed","delivered"],["invoiced","delivered"],["paid","delivered"]])("allows the Express Jobs forward step %s to %s", (from,to) => {
    expect(()=>requireStageTransition({...backward,type:"express_job",from,to,role:"owner"})).not.toThrow();
  });
  it.each([["waiting","delivered"],["on_hold","delivered"]])("prevents skipped Express Jobs steps %s to %s", (from,to) => {
    expect(()=>requireStageTransition({...backward,type:"express_job",from,to,role:"owner"})).toThrow("Complete the current Express Job stage");
  });
  it.each(["new", "waiting", "on_hold", "qc", "in_progress"])("identifies a backward move to %s", to => {
    expect(isBackwardMove("completed", to, "service_job")).toBe(true);
  });
  it("uses the real inspection stage order", () => {
    expect(isBackwardMove("completed", "in_progress", "inspection")).toBe(true);
    expect(isBackwardMove("qc", "in_progress", "service_job")).toBe(false);
  });
  it.each([
    {}, { confirmed: true }, { reason: "Correction" },
    { confirmed: true, reason: "   ", expectedStatus: "completed" },
    { confirmed: true, reason: "Correction" },
  ])("does not allow a backward move without explicit confirmation, reason and reviewed source", extra => {
    expect(() => requireStageTransition({ ...backward, ...extra })).toThrow("Confirm the backward move");
  });
  it("allows a confirmed, reasoned move before invoicing", () => {
    expect(() => requireStageTransition({ ...backward, confirmed: true, reason: "Reinspect the leak", expectedStatus: "completed" })).not.toThrow();
  });
  it.each(["service_advisor", "technician", "cashier", "parts_manager", "receptionist"])("blocks %s from rewinding an invoiced job", role => {
    expect(() => requireStageTransition({ ...backward, role, invoiced: true, confirmed: true, reason: "Correction", expectedStatus: "completed" })).toThrow("Only an Owner or Admin");
  });
  it.each(["owner", "admin"])("allows %s after invoicing but still requires confirmation and reason", role => {
    expect(() => requireStageTransition({ ...backward, role, invoiced: true })).toThrow("Confirm the backward move");
    expect(() => requireStageTransition({ ...backward, role, invoiced: true, confirmed: true, reason: "Reinspect", expectedStatus: "completed" })).not.toThrow();
  });
  it("protects a paid stage even if the invoice is missing", () => {
    expect(() => requireStageTransition({ ...backward, from: "paid" })).toThrow("Only an Owner or Admin");
  });
  it.each(["new", "waiting", "qc", "in_progress", "completed", "invoiced", "paid", "cancelled"])("never rewinds Delivered to %s, even for the owner", to => {
    expect(() => requireStageTransition({ ...backward, from: "delivered", to, role: "owner", confirmed: true, reason: "Correction", expectedStatus: "delivered" })).toThrow("Use Reopen as comeback");
  });
  it("rejects stale reviewed stages and cancelled jobs", () => {
    expect(() => requireStageTransition({ ...backward, confirmed: true, reason: "Correction", expectedStatus: "invoiced" })).toThrow("has changed");
    expect(() => requireStageTransition({ ...backward, from: "cancelled" })).toThrow("Cancelled jobs");
  });
  it("allows ordinary forward moves without backward-move confirmation", () => {
    expect(() => requireStageTransition({ ...backward, from: "qc", to: "in_progress" })).not.toThrow();
  });
  it("only owners and admins may create a comeback for a delivered job", () => {
    expect(() => requireComeback("owner", "delivered")).not.toThrow();
    expect(() => requireComeback("admin", "delivered")).not.toThrow();
    expect(() => requireComeback("technician", "delivered")).toThrow("Owner or Admin");
    expect(() => requireComeback("owner", "paid")).toThrow("Only a delivered job");
  });
  it("ignores malformed or unrelated comeback metadata", () => {
    expect(parseComebackLink("not json")).toBeNull();
    expect(parseComebackLink('{"direction":"parent","jobId":"bad"}')).toBeNull();
    expect(parseComebackLink(JSON.stringify({ direction: "parent", jobId: "11111111-1111-4111-8111-111111111111", ref: "JC-TEST", reason: "Leak returned" }))?.ref).toBe("JC-TEST");
  });
});
