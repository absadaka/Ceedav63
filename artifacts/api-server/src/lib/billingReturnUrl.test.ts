import type { Request } from "express";
import { describe, expect, it } from "vitest";
import { billingReturnOrigin } from "./billingReturnUrl.js";

const req = (origin?: string) => ({ get: () => origin }) as unknown as Pick<Request, "get">;
describe("billing return origins", () => {
  const production = { REPLIT_DEPLOYMENT: "1", APP_URL: "https://www.ceeda.me" } as NodeJS.ProcessEnv;
  it.each(["https://getceeda.com", "https://www.getceeda.com"])("keeps %s sessions on their original website", origin => {
    expect(billingReturnOrigin(req(origin), production)).toBe(origin);
  });
  it.each([undefined, "https://getceeda.com.evil.invalid", "https://evil.invalid", "https://www.ceeda.me", "null"])("rejects untrusted or legacy return origin %s", origin => {
    expect(billingReturnOrigin(req(origin), production)).toBe("https://getceeda.com");
  });
  it("keeps preview isolated even when APP_URL points at production", () => {
    const env = { APP_URL: "https://www.ceeda.me", REPLIT_DEV_DOMAIN: "fixture.replit.dev" } as NodeJS.ProcessEnv;
    expect(billingReturnOrigin(req("https://evil.invalid"), env)).toBe("https://fixture.replit.dev");
  });
});
