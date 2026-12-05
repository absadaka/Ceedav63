import { describe, expect, it } from "vitest";
import { isPayloadTooLarge } from "./requestErrors.js";

describe("request body errors", () => {
  it("recognizes the parser's oversized request error", () => {
    expect(isPayloadTooLarge({ type: "entity.too.large", status: 413 })).toBe(true);
  });
  it.each([null, undefined, {}, new Error("database unavailable"), { type: "entity.parse.failed" }])(
    "does not misclassify unrelated errors", error => {
      expect(isPayloadTooLarge(error)).toBe(false);
    },
  );
});
