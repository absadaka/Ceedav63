import { describe, expect, it, vi } from "vitest";
import type { File } from "@google-cloud/storage";
import { InvalidCheckInAttachment, validateCheckInAttachment, validateCheckInAttachments } from "./checkInUploads";

const key = "custom:aclPolicy";
function mockFile(overrides: Record<string, unknown> = {}) {
  const file = {
    getMetadata: vi.fn().mockResolvedValue([{ contentType: "image/png", size: "100", generation: "12345", metageneration: "1", ...overrides }]),
    setMetadata: vi.fn().mockResolvedValue([{}]),
  };
  return { file: file as unknown as Pick<File, "getMetadata" | "setMetadata">, ...file };
}

describe("fast private check-in attachment validation", () => {
  it("uses one metadata read and a conditional private claim", async () => {
    const mock = mockFile();
    await validateCheckInAttachment(mock.file, "workshop");
    expect(mock.getMetadata).toHaveBeenCalledTimes(1);
    expect(mock.setMetadata).toHaveBeenCalledExactlyOnceWith(
      { metadata: { [key]: JSON.stringify({ owner: "workshop", visibility: "private" }) } },
      { ifGenerationMatch: 12345, ifMetagenerationMatch: 1 },
    );
  });
  it.each([
    { contentType: "text/html" }, { size: "10485761" }, { size: "invalid" }, { size: "0" },
  ])("rejects invalid content before changing ownership: %j", async overrides => {
    const mock = mockFile(overrides);
    await expect(validateCheckInAttachment(mock.file, "workshop")).rejects.toBeInstanceOf(InvalidCheckInAttachment);
    expect(mock.setMetadata).not.toHaveBeenCalled();
  });
  it("rejects another workshop's file", async () => {
    const mock = mockFile({ metadata: { [key]: JSON.stringify({ owner: "other", visibility: "private" }) } });
    await expect(validateCheckInAttachment(mock.file, "workshop")).rejects.toThrow("different account");
    expect(mock.setMetadata).not.toHaveBeenCalled();
  });
  it("skips redundant writes for a private retry owned by this workshop", async () => {
    const mock = mockFile({ metadata: { [key]: JSON.stringify({ owner: "workshop", visibility: "private" }) } });
    await validateCheckInAttachment(mock.file, "workshop");
    expect(mock.getMetadata).toHaveBeenCalledTimes(1);
    expect(mock.setMetadata).not.toHaveBeenCalled();
  });
  it("removes public access and access rules on a same-owner attachment", async () => {
    const mock = mockFile({ metadata: { [key]: JSON.stringify({ owner: "workshop", visibility: "public", aclRules: [{ group: "all" }] }) } });
    await validateCheckInAttachment(mock.file, "workshop");
    expect(mock.setMetadata.mock.calls[0][0].metadata[key]).toBe(JSON.stringify({ owner: "workshop", visibility: "private" }));
  });
  it("fails closed if storage detects a concurrent ownership/content change", async () => {
    const mock = mockFile();
    mock.setMetadata.mockRejectedValue(Object.assign(new Error("Precondition failed"), { code: 412 }));
    await expect(validateCheckInAttachment(mock.file, "workshop")).rejects.toThrow("Precondition failed");
  });
  it("fails closed for missing metadata or malformed ownership", async () => {
    for (const overrides of [{ metageneration: undefined }, { metadata: { [key]: "not json" } }]) {
      const mock = mockFile(overrides);
      await expect(validateCheckInAttachment(mock.file, "workshop")).rejects.toThrow();
      expect(mock.setMetadata).not.toHaveBeenCalled();
    }
  });
  it("limits parallel storage claims to four", async () => {
    let active = 0, peak = 0;
    const mocks = Array.from({ length: 9 }, () => {
      const mock = mockFile();
      mock.setMetadata.mockImplementation(async () => {
        peak = Math.max(peak, ++active);
        await new Promise(resolve => setTimeout(resolve, 5));
        active--;
        return [{}];
      });
      return mock;
    });
    await validateCheckInAttachments(mocks.map(mock => mock.file), "workshop");
    expect(peak).toBe(4);
    expect(active).toBe(0);
    expect(mocks.every(mock => mock.getMetadata.mock.calls.length === 1)).toBe(true);
  });
});
