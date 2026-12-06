import { beforeEach, describe, expect, it, vi } from "vitest";
const storage=vi.hoisted(()=>({remove:vi.fn(),reference:vi.fn()}));
vi.mock("../lib/objectStorage.js",()=>({
  ObjectStorageService:class { getObjectEntityReference=storage.reference; },
  ObjectNotFoundError:class extends Error {},
  objectStorageClient:{},
}));
vi.mock("./completionReports.js",()=>({deny:vi.fn()}));
import { deleteUnconfirmedEvidence } from "./reportEvidence.js";
beforeEach(()=>{
  storage.remove.mockReset().mockResolvedValue(undefined);
  storage.reference.mockReset().mockReturnValue({delete:storage.remove});
});
describe("staging-only evidence deletion",()=>{
  it("tolerates already absent objects and sets a deletion deadline",async()=>{
    const path="/objects/uploads/068e81e0-d268-4773-af82-4f932a949c0f";
    await deleteUnconfirmedEvidence(path);
    expect(storage.reference).toHaveBeenCalledExactlyOnceWith(path);
    expect(storage.remove).toHaveBeenCalledExactlyOnceWith({ignoreNotFound:true});
  });
  it.each([
    "/objects/report-evidence/068e81e0-d268-4773-af82-4f932a949c0f",
    "/objects/uploads/../report-evidence/photo",
    "https://example.invalid/objects/uploads/photo",
    "/objects/other/photo",
  ])("refuses non-staging paths: %s",async path=>{
    await expect(deleteUnconfirmedEvidence(path)).rejects.toThrow("staging path");
    expect(storage.reference).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
  });
  it("propagates storage errors so the reservation can be retried",async()=>{
    storage.remove.mockRejectedValue(new Error("Storage unavailable"));
    await expect(deleteUnconfirmedEvidence("/objects/uploads/068e81e0-d268-4773-af82-4f932a949c0f"))
      .rejects.toThrow("Storage unavailable");
  });
  it("bounds the lock duration when storage does not respond",async()=>{
    vi.useFakeTimers();
    try {
      storage.remove.mockReturnValue(new Promise(()=>{}));
      const result=deleteUnconfirmedEvidence("/objects/uploads/068e81e0-d268-4773-af82-4f932a949c0f");
      const assertion=expect(result).rejects.toThrow("timed out");
      await vi.advanceTimersByTimeAsync(10_000);
      await assertion;
    } finally { vi.useRealTimers(); }
  });
});
