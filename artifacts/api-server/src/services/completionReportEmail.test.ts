import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ query: vi.fn(), images: vi.fn() }));
vi.mock("@workspace/db", () => ({ pool: { query: mocks.query } }));
vi.mock("./reportEvidence", () => ({ reportImages: mocks.images }));
import { customerReportText } from "../lib/completionReportSchema";
import { approvedInvoiceReport, completionReportEmailHtml, shortReportSummary } from "./completionReportEmail";
const body = { tasks: [{ id:"11111111-1111-4111-8111-111111111111", description:"Replace oil", status:"completed" as const, reason:"" }],
  parts:[], inspections:[], findings:[], photos:[], comments:"Checked <script>alert(1)</script>\nAll done" };
beforeEach(() => vi.clearAllMocks());
describe("inline invoice completion report", () => {
  it("omits retired Express sections even from older stored reports", () => {
    const legacy = { ...body,
      inspections: [{ id: "inspection", name: "Legacy check", status: "good" as const, reading: null, unit: "", comments: "" }],
      findings: [{ id: "finding", description: "Legacy finding", severity: "attention" as const, recommendation: "", timing: "next_service" as const }],
      photos: [{ id: "photo", asset_id: "asset", label: "before" as const, caption: "Legacy photo", annotation: "", related_id: null }],
    };
    const html = completionReportEmailHtml(legacy, { job_type: "express_job" }, 1);
    expect(html).toContain("Replace oil");
    for (const text of ["Inspection Results", "Additional Findings", "Photos and Evidence", "Legacy check", "Legacy finding", "Legacy photo"]) expect(html).not.toContain(text);
    expect(completionReportEmailHtml(legacy, { job_type: "service_job" }, 1)).toContain("Legacy check");
    expect(legacy.photos).toHaveLength(1);
  });
  it("does not leak hidden sections or final comments into customer HTML", () => {
    const html = completionReportEmailHtml({...body,visibility:{comments:false,inspections:false,findings:false,photos:false}}, {}, 1);
    expect(html).not.toContain("Work Summary");
    expect(html).not.toContain("alert(1)");
    expect(html).toContain("Replace oil");
  });
  it("leaves out untouched inspection checks and hides an empty section", () => {
    const untouched = ["Engine condition","Battery","Brake pads"].map((name, i) => ({ id: `0000000${i}-0000-4000-8000-000000000000`, name, status: "not_inspected" as const, reading: null, unit: "", comments: "" }));
    const empty = completionReportEmailHtml({ ...body, inspections: untouched }, { job_type: "service_job" }, 1);
    expect(empty).not.toContain("Inspection Results");
    expect(empty).not.toContain("not inspected");
    const mixed = completionReportEmailHtml({ ...body, inspections: [...untouched,
      { id: "inspection-good", name: "Tyres", status: "good" as const, reading: 4, unit: "mm", comments: "" },
      { id: "inspection-note", name: "Coolant level", status: "not_inspected" as const, reading: null, unit: "", comments: "Customer declined check" },
    ] }, { job_type: "service_job" }, 1);
    expect(mixed).toContain("Inspection Results");
    expect(mixed).toContain("Tyres");
    expect(mixed).toContain("Customer declined check");
    expect(mixed).not.toContain("Engine condition");
  });
  it("keeps untouched inspection checks out of the shared report text", () => {
    const untouched = { id: "inspection-untouched", name: "Battery", status: "not_inspected" as const, reading: null, unit: "", comments: "" };
    expect(customerReportText({ ...body, inspections: [untouched] })).not.toContain("Inspection results");
    const text = customerReportText({ ...body, inspections: [untouched, { ...untouched, id: "na", name: "AC system", status: "not_applicable" as const }] });
    expect(text).toContain("AC system: not applicable");
    expect(text).not.toContain("Battery");
  });
  it("keeps the invoice email summary short and on one line", () => {
    expect(shortReportSummary("Oil changed.\n\n Road test passed.")).toBe("Oil changed. Road test passed.");
    expect(shortReportSummary("x".repeat(500)).length).toBeLessThanOrEqual(160);
  });
  it("renders readable sections and escapes user content", () => {
    const html = completionReportEmailHtml(body, {vehicle:"BMW X5", technician_name:"A & B",job_ref:"JC-1"},1);
    expect(html).toContain("Work Performed");
    expect(html).toContain("Replace oil");
    expect(html).toContain("Work Summary");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("<br>All done");
    expect(html).not.toContain("<script>");
  });
  it("omits unapproved reports and scopes the lookup to the invoice tenant and job", async () => {
    mocks.query.mockResolvedValue({rows:[]});
    expect(await approvedInvoiceReport("tenant","job")).toBeUndefined();
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("status='approved'"),["tenant","job"]);
    expect(mocks.images).not.toHaveBeenCalled();
  });
  it("uses embedded photo content IDs and never attaches a PDF", async () => {
    const id="22222222-2222-4222-8222-222222222222";
    mocks.query.mockResolvedValue({rows:[{id:"report",context:{vehicle:"BMW"},version:2,body:{...body,photos:[{id,asset_id:id,label:"after",caption:"Finished",annotation:"",related_id:null}]}}]});
    mocks.images.mockResolvedValue({[id]:Buffer.from("image")});
    const result=await approvedInvoiceReport("tenant","job");
    expect(result?.html).toContain(`src="cid:report-${id}"`);
    expect(result?.attachments).toEqual([{filename:`report-photo-${id}.jpg`,content:Buffer.from("image"),contentId:`report-${id}`}]);
    expect(result?.attachments.some(a=>a.filename.endsWith(".pdf"))).toBe(false);
  });
});
