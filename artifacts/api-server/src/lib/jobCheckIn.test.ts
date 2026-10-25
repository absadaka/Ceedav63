import { describe, expect, it } from "vitest";
import { CHECK_IN_TERMS_VERSION, checkInInput, checkInPaths, parseCheckIn, uploadTicket, verifyUploadTicket } from "./jobCheckIn";
const valid = {
  mileage: 56230, levelPercent: 50, checkedInAt: "2026-10-25T10:30:00+04:00",
  concern: "Inspect steering noise", services: ["General Inspection"], notes: "",
  advisorId: null, valuablesAccepted: true, termsAccepted: true, termsVersion: CHECK_IN_TERMS_VERSION,
  signature: { mode: "typed", name: "Fictional Customer" }, photos: [], damage: [],
};
describe("check-in validation", () => {
  it("accepts a complete check-in without editing booking identity", () => expect(checkInInput.safeParse(valid).success).toBe(true));
  it.each([0, 25, 50, 75, 100, null])("accepts fuel/charge %s", levelPercent => expect(checkInInput.safeParse({ ...valid, levelPercent }).success).toBe(true));
  it.each([-1, 101, 0.5, "50"])("rejects invalid fuel/charge %s", levelPercent => expect(checkInInput.safeParse({ ...valid, levelPercent }).success).toBe(false));
  it.each([-1, 1.5, "56230", null])("rejects invalid mileage %s", mileage => expect(checkInInput.safeParse({ ...valid, mileage }).success).toBe(false));
  it("accepts zero mileage", () => expect(checkInInput.safeParse({ ...valid, mileage: 0 }).success).toBe(true));
  it.each(["valuablesAccepted", "termsAccepted"])("requires customer confirmation %s", key => expect(checkInInput.safeParse({ ...valid, [key]: false }).success).toBe(false));
  it("requires current terms", () => expect(checkInInput.safeParse({ ...valid, termsVersion: "outdated" }).success).toBe(false));
  it("rejects editing fetched identity and next-stage fields", () => {
    for (const key of ["client_name", "vin", "technician_id", "bay"]) expect(checkInInput.safeParse({ ...valid, [key]: "edited" }).success).toBe(false);
  });
  it("requires a real typed name", () => expect(checkInInput.safeParse({ ...valid, signature: { mode: "typed", name: " " } }).success).toBe(false));
  it("requires an uploaded image for a drawn signature", () => expect(checkInInput.safeParse({ ...valid, signature: { mode: "drawn" } }).success).toBe(false));
  it("rejects invalid condition coordinates", () => expect(checkInInput.safeParse({ ...valid, damage: [{ x: 101, y: 50, type: "Dent", note: "" }] }).success).toBe(false));
  it("rejects external images and raw data URLs", () => {
    for (const path of ["https://example.test/x.png", "data:image/png;base64,abc", "/objects/../secret"]) expect(checkInInput.safeParse({ ...valid, photos: [{ path, ticket: "x" }] }).success).toBe(false);
  });
});
describe("private image upload tickets", () => {
  const secret = "fictional-test-only-secret", path = "/objects/uploads/1234abcd";
  const ticket = uploadTicket("tenant-a", "job-a", path, secret, 1000);
  it("accepts a job-bound unexpired upload", () => expect(verifyUploadTicket(ticket, "tenant-a", "job-a", path, secret, 1001)).toBe(true));
  it("rejects another tenant, job, path or key", () => {
    expect(verifyUploadTicket(ticket, "tenant-b", "job-a", path, secret, 1001)).toBe(false);
    expect(verifyUploadTicket(ticket, "tenant-a", "job-b", path, secret, 1001)).toBe(false);
    expect(verifyUploadTicket(ticket, "tenant-a", "job-a", `${path}1`, secret, 1001)).toBe(false);
    expect(verifyUploadTicket(ticket, "tenant-a", "job-a", path, "other", 1001)).toBe(false);
  });
  it("rejects expired and malformed tickets", () => {
    expect(verifyUploadTicket(ticket, "tenant-a", "job-a", path, secret, 99999999)).toBe(false);
    expect(verifyUploadTicket("x.y", "tenant-a", "job-a", path, secret)).toBe(false);
  });
  it("reads only attachment paths from a saved record", () => expect(checkInPaths({ photos: [path], signature: { mode: "drawn", image: path }, damage: [{ photo: path }] })).toEqual([path, path, path]));
  it("safely handles legacy/malformed note JSON", () => {
    expect(parseCheckIn("{}")).toBeNull(); expect(parseCheckIn("not json")).toBeNull();
    expect(parseCheckIn(JSON.stringify({ version: 1, recordedAt: "2026-10-25" }))).not.toBeNull();
  });
});
