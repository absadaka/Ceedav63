import { afterEach, describe, expect, it, vi } from "vitest";
import { getStripeSecretKey } from "./stripeClient";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe("development Stripe safety", () => {
  it("uses an explicitly configured test key without contacting the connector", async () => {
    vi.stubEnv("REPLIT_DEPLOYMENT", "0");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fixture_only");
    const network = vi.fn();
    vi.stubGlobal("fetch", network);
    expect(await getStripeSecretKey()).toBe("sk_test_fixture_only");
    expect(network).not.toHaveBeenCalled();
  });
  it("never falls back to a live key in development", async () => {
    vi.stubEnv("REPLIT_DEPLOYMENT", "0");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_fixture_only");
    vi.stubEnv("REPL_IDENTITY", "fixture");
    vi.stubEnv("REPLIT_CONNECTORS_HOSTNAME", "fixture.invalid");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      json: async () => ({ items: [{ settings: { publishable: "pk_live_fixture_only", secret: "sk_live_fixture_only" } }] }),
    }));
    await expect(getStripeSecretKey()).rejects.toThrow("Live payments are blocked");
  });
});
