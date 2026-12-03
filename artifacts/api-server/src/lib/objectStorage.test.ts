import { beforeEach, describe, expect, it, vi } from "vitest";
const save = vi.hoisted(() => vi.fn());
vi.mock("@google-cloud/storage", () => ({
  Storage: class { bucket() { return { file: () => ({ save }) }; } },
}));
import { ObjectStorageService } from "./objectStorage";

beforeEach(() => { save.mockReset().mockResolvedValue(undefined); });
describe("reserved object storage writes", () => {
  it("rejects empty and oversized content before any cloud write", async () => {
    const storage = new ObjectStorageService();
    await expect(storage.saveReservedUpload("/objects/uploads/fixture", Buffer.alloc(0), "image/png")).rejects.toThrow();
    await expect(storage.saveReservedUpload("/objects/uploads/fixture", Buffer.alloc(10485761), "image/png")).rejects.toThrow();
    expect(save).not.toHaveBeenCalled();
  });
  it("uses a create-only write with a deadline and declared content type", async () => {
    const storage = new ObjectStorageService();
    vi.spyOn(storage, "getPrivateObjectDir").mockReturnValue("/fixture-bucket/private");
    await storage.saveReservedUpload("/objects/uploads/fixture", Buffer.from("abc"), "image/png");
    expect(save).toHaveBeenCalledWith(Buffer.from("abc"), expect.objectContaining({
      resumable: false, contentType: "image/png", preconditionOpts: { ifGenerationMatch: 0 }, timeout: 30_000,
    }));
  });
});
