import { describe, expect, it } from "vitest";
import { parseHandoverInput } from "./jobHandover.js";

const signature = `data:image/png;base64,${Buffer.concat([
  Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(220, 1),
]).toString("base64")}`;
const quick = { keysReturned: true, rating: 5, signature };

describe("Express quick handover", () => {
  it("accepts keys, rating and signature without asserting vehicle condition", () => {
    const result = parseHandoverInput(quick, true);
    expect(result.rating).toBe(5);
    expect(result.conditionConfirmed).toBeUndefined();
  });
  it.each([
    { ...quick, keysReturned: false },
    { ...quick, rating: 0 },
    { ...quick, rating: 6 },
    { ...quick, signature: "" },
  ])("rejects incomplete handover %j", input => {
    expect(() => parseHandoverInput(input, true)).toThrow();
  });
  it("still requires vehicle condition for ordinary Job Cards", () => {
    expect(() => parseHandoverInput(quick)).toThrow();
    expect(parseHandoverInput({ ...quick, conditionConfirmed: true }).conditionConfirmed).toBe(true);
  });
});
