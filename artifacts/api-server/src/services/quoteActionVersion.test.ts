import { describe, expect, it, vi } from "vitest";

describe("quotation approval links identify the sent revision", () => {
  it("authenticates the revision and rejects a changed version", async () => {
    vi.stubEnv("SESSION_SECRET", "fictional-quote-version-test-secret");
    const { generateQuoteActionToken, verifyQuoteActionToken } = await import("./email");
    const token = generateQuoteActionToken("fictional-quote", "approve", "1234567");
    expect(verifyQuoteActionToken(token)).toMatchObject({ quotationId: "fictional-quote", action: "approve", version: "1234567" });
    const tampered = Buffer.from(Buffer.from(token, "base64url").toString().replace(":1234567:", ":7654321:")).toString("base64url");
    expect(verifyQuoteActionToken(tampered)).toBeNull();
    vi.unstubAllEnvs();
  });
  it("still parses unchanged legacy links for the server's revision check", async () => {
    const { generateQuoteActionToken, verifyQuoteActionToken } = await import("./email");
    expect(verifyQuoteActionToken(generateQuoteActionToken("fictional-quote", "approve"))).toEqual({ quotationId: "fictional-quote", action: "approve" });
  });
});
