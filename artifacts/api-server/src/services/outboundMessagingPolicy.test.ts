import { afterEach, describe, expect, it, vi } from "vitest";
import { automatedMessagingEnabled, outboundMessagingEnabled } from "./outboundMessagingPolicy";
afterEach(() => vi.unstubAllEnvs());
describe("preview messaging opt-in", () => {
  it("defaults to disabled", () => {
    vi.stubEnv("REPLIT_DEPLOYMENT", "");
    vi.stubEnv("DEVELOPMENT_OUTBOUND_MESSAGING", "");
    expect(outboundMessagingEnabled()).toBe(false);
  });
  it("allows explicit sends but never automation in preview, even in a production build", () => {
    vi.stubEnv("REPLIT_DEPLOYMENT", "");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DEVELOPMENT_OUTBOUND_MESSAGING", "1");
    expect(outboundMessagingEnabled()).toBe(true);
    expect(automatedMessagingEnabled()).toBe(false);
  });
  it("preserves production messaging", () => {
    vi.stubEnv("REPLIT_DEPLOYMENT", "1");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DEVELOPMENT_OUTBOUND_MESSAGING", "");
    expect(outboundMessagingEnabled()).toBe(true);
    expect(automatedMessagingEnabled()).toBe(true);
  });
});
