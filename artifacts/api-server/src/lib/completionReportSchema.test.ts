import { describe,it,expect } from "vitest";
import { randomUUID } from "node:crypto";
import { reportBodySchema, submissionErrors, customerReportText } from "./completionReportSchema.js";

const valid=()=>reportBodySchema.parse({
  tasks:[{id:randomUUID(),description:"Oil filter replacement",status:"completed"}],
  parts:[],inspections:[],findings:[],photos:[],comments:"Replaced oil filter.",
});
describe("Completion report validation",()=>{
  it("saves visibility without deleting internal details and excludes hidden customer text",()=>{
    const body=reportBodySchema.parse({...valid(),visibility:{inspections:false,findings:false,photos:false,comments:false}});
    expect(body.comments).toBe("Replaced oil filter.");
    expect(body.visibility?.comments).toBe(false);
    expect(customerReportText(body)).not.toContain("Replaced oil filter.");
    expect(customerReportText(body)).not.toContain("Inspection results");
    expect(customerReportText(body)).toContain("Oil filter replacement");
    expect(()=>reportBodySchema.parse({...valid(),visibility:{comments:"false"}})).toThrow();
  });
  it("requires a reason for incomplete work",()=>{
    const body=valid();body.tasks[0].status="partial";
    expect(submissionErrors(body)).toContain("Explain each incomplete or partially completed task.");
    body.tasks[0].reason="Customer requested remaining work at next visit.";
    expect(submissionErrors(body)).toEqual([]);
  });
  it("uses only the technician's typed comments",()=>{
    expect(customerReportText(valid())).toContain("Replaced oil filter.");
    expect(()=>reportBodySchema.parse({...valid(),polished_comments:"Invented detail"})).toThrow();
  });
  it("rejects financial fields and invalid readings/quantities",()=>{
    expect(()=>reportBodySchema.parse({...valid(),unit_price:100})).toThrow();
    expect(()=>reportBodySchema.parse({...valid(),parts:[{id:randomUUID(),name:"Oil",quantity:-1,status:"installed"}]})).toThrow();
    expect(()=>reportBodySchema.parse({...valid(),inspections:[{id:randomUUID(),name:"Battery",status:"good",reading:Infinity}]})).toThrow();
  });
  it("preserves measurements and unfinished work in customer text",()=>{
    const body=valid();body.inspections=[{id:randomUUID(),name:"Brake pads",status:"attention",reading:3,unit:"mm",comments:"Front pads."}];
    expect(customerReportText(body)).toContain("Brake pads: attention (3 mm)");
  });
});
