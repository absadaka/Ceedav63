import { describe, it, expect } from "vitest";
import { normalizeJobNoteMedia } from "./jobNoteMedia";

describe("job note media response normalization", () => {
  it("converts legacy empty objects to empty attachment lists", () => {
    expect(normalizeJobNoteMedia({})).toEqual([]);
  });

  it("accepts an empty array", () => {
    expect(normalizeJobNoteMedia([])).toEqual([]);
  });

  it.each([null, undefined, "", "[]", 3])("handles non-array values without throwing: %s", (media) => {
    expect(normalizeJobNoteMedia(media)).toEqual([]);
  });

  it("preserves valid images and videos in order", () => {
    const media = [{ url: "/objects/test-image", kind: "image" }, { url: "/objects/test-video", kind: "video" }];
    expect(normalizeJobNoteMedia(media)).toEqual(media);
  });

  it("ignores malformed entries without discarding valid attachments", () => {
    expect(normalizeJobNoteMedia([
      null, {}, { url: 12, kind: "image" }, { url: "", kind: "video" },
      { url: "   ", kind: "image" }, { url: "/test", kind: "unknown" },
      { url: "/objects/valid", kind: "image" },
    ])).toEqual([{ url: "/objects/valid", kind: "image" }]);
  });
});
