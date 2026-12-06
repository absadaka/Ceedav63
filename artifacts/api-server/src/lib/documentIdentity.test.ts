import { describe, expect, it, vi } from "vitest";
vi.mock("@workspace/db", () => ({ db: {}, usersTable: {} }));
import { documentIdentity } from "./documentIdentity";
import { quotationPdfHtml } from "../services/pdfTemplates";

const members = [
  { id: "owner", name: "Workshop Owner", email: "owner@example.invalid" },
  { id: "advisor", name: "Service Advisor", email: "advisor@example.invalid" },
];

describe("customer document staff privacy", () => {
  it.each(members)("hides $id login addresses even when saved as workshop contact", member => {
    expect(documentIdentity(` ${member.email.toUpperCase()} `, members, member.id)).toEqual({
      email: null, preparedByName: member.name,
    });
  });
  it("preserves a distinct business email and uses names only", () => {
    expect(documentIdentity("contact@example.invalid", members, "owner")).toEqual({
      email: "contact@example.invalid", preparedByName: "Workshop Owner",
    });
  });
  it("never falls back to a login for missing or legacy names", () => {
    expect(documentIdentity(null, members, "removed").preparedByName).toBeNull();
    expect(documentIdentity(null, [{ ...members[0], name: "owner@example.invalid" }], "owner").preparedByName).toBeNull();
    expect(documentIdentity(null, [{ ...members[0], name: "Owner <owner@example.invalid>" }], "owner").preparedByName).not.toContain("@");
  });
  it("renders the staff name, not their address, while retaining customer email", () => {
    const identity = documentIdentity(members[0].email, members, "owner");
    const html = quotationPdfHtml(
      { name: "Workshop", currency: "AED", email: identity.email },
      { ref: "QT-TEST", status: "draft", date: "2026-12-06", lines: [],
        clientName: "Customer", clientEmail: "customer@example.invalid", preparedByName: identity.preparedByName },
    );
    expect(html).toContain("Prepared by: Workshop Owner");
    expect(html).toContain("customer@example.invalid");
    for (const member of members) expect(html).not.toContain(member.email);
  });
  it("escapes staff names in quotation markup", () => {
    const html = quotationPdfHtml({ name: "Workshop", currency: "AED" },
      { ref: "QT", status: "draft", date: null, lines: [], preparedByName: "<Owner>" });
    expect(html).toContain("Prepared by: &lt;Owner&gt;");
  });
});
