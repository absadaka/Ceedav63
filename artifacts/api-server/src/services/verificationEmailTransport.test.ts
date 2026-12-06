import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sendEmail } from "./email";

// Use the actual provider SDK, but intercept fetch before it can use the network.
// Dummy configuration is test-only and never supplied to a live request.
beforeEach(() => {
  vi.stubEnv("DEVELOPMENT_OUTBOUND_MESSAGING", "1");
  vi.stubEnv("RESEND_API_KEY", "test-fixture-not-a-real-key");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
const input = {
  to: "fixture@example.invalid", subject: "Verify fixture", html: "<p>fixture</p>",
  tenantId: "platform", shopName: "Fixture", idempotencyKey: "verification-email/fixture",
  sensitive: true, deliveryTimeoutMs: 25,
};

it("forwards a stable idempotency key and a real abort signal through the provider SDK", async () => {
  const fetch = vi.fn(async (_url: unknown, options: RequestInit) => {
    expect(new Headers(options.headers).get("Idempotency-Key")).toBe(input.idempotencyKey);
    expect(options.signal).toBeInstanceOf(AbortSignal);
    return new Response(JSON.stringify({ id: "fixture-accepted" }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetch);
  expect(await sendEmail(input)).toMatchObject({ success: true, id: "fixture-accepted" });
  expect(fetch).toHaveBeenCalledOnce();
});

it("aborts a stalled request so delivery can retry without holding database locks indefinitely", async () => {
  let aborted = false;
  vi.stubGlobal("fetch", vi.fn((_url: unknown, options: RequestInit) => new Promise((_resolve, reject) => {
    options.signal!.addEventListener("abort", () => {
      aborted = true;
      reject(new Error("fixture aborted"));
    }, { once: true });
  })));
  expect(await sendEmail(input)).toMatchObject({ success: false });
  expect(aborted).toBe(true);
});

it("uses the supplied transaction-read sender settings without borrowing another database connection", async () => {
  const { db } = await import("@workspace/db");
  const select = vi.spyOn(db, "select").mockImplementation(() => {
    throw new Error("Nested connection lookup is not allowed");
  });
  const fetch = vi.fn(async (_url: unknown, options: RequestInit) => {
    const body = JSON.parse(String(options.body));
    expect(body.from).toContain("Fixture sender");
    expect(body.reply_to).toBe("reply@example.invalid");
    return new Response(JSON.stringify({ id: "fixture-accepted" }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetch);
  try {
    expect(await sendEmail({
      ...input, tenantId: "00000000-0000-4000-8000-000000000000",
      tenantEmailConfig: { fromName: "Fixture sender", replyTo: "reply@example.invalid" },
    })).toMatchObject({ success: true });
    expect(select).not.toHaveBeenCalled();
  } finally { select.mockRestore(); }
});
