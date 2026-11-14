import { describe, expect, it } from "vitest";
import { invitationPassword } from "./invitationPassword";

describe("invitation password isolation", () => {
  it("uses the configured shared testing password in preview", () => {
    expect(invitationPassword({ DEVELOPMENT_TEST_ACCOUNT_PASSWORD: "fictional-test-value" }))
      .toBe("fictional-test-value");
  });
  it("uses deployment identity, not NODE_ENV, for preview builds", () => {
    expect(invitationPassword({ NODE_ENV: "production", DEVELOPMENT_TEST_ACCOUNT_PASSWORD: "fictional-test-value" }))
      .toBe("fictional-test-value");
  });
  it("fails explicitly when testing configuration is missing", () => {
    expect(() => invitationPassword({})).toThrow("required for testing invitations");
  });
  it("never reads the shared credential in a live deployment", () => {
    const env = {
      REPLIT_DEPLOYMENT: "1",
      get DEVELOPMENT_TEST_ACCOUNT_PASSWORD(): string { throw new Error("Live code read a testing secret"); },
    };
    expect(invitationPassword(env)).toMatch(/^[A-Za-z0-9_-]{8}$/);
  });
});
