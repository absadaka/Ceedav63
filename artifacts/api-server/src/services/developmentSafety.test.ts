import { afterEach, describe, expect, it, vi } from "vitest";
import { sendEmail, sendPlatformEmail } from "./email";
import { getUncachableStripeClient, getStripeSecretKey } from "./stripeClient";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
describe("development copies cannot contact live recipients or payment services", () => {
  it("blocks tenant and platform email before using a configured provider", async () => {
    vi.stubEnv("REPLIT_DEPLOYMENT", "");
    vi.stubEnv("DEVELOPMENT_OUTBOUND_MESSAGING", "");
    vi.stubEnv("RESEND_API_KEY", "fictional-key");
    const request = vi.fn(); vi.stubGlobal("fetch", request);
    await expect(sendEmail({ to: "customer@preview.invalid", subject: "Test", html: "<p>Test</p>", tenantId: "test", shopName: "Test" }))
      .resolves.toMatchObject({ success: false, reason: "outgoing_email_disabled_in_testing" });
    await expect(sendPlatformEmail({ to: "customer@preview.invalid", subject: "Test", html: "<p>Test</p>" }))
      .resolves.toMatchObject({ success: false });
    expect(request).not.toHaveBeenCalled();
  });
  it("blocks Stripe credentials and API clients even with NODE_ENV=production", async () => {
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("REPLIT_DEPLOYMENT", "");
    const request = vi.fn(); vi.stubGlobal("fetch", request);
    await expect(getUncachableStripeClient()).rejects.toThrow("disabled in testing");
    await expect(getStripeSecretKey()).rejects.toThrow("disabled in testing");
    expect(request).not.toHaveBeenCalled();
  });
});
