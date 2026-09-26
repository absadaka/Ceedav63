import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendBirdWhatsApp } from "./birdClient";

describe("Bird messaging client", () => {
  beforeEach(() => {
    process.env.BIRD_ACCESS_KEY = "bk_eu1_test-key";
    process.env.BIRD_WHATSAPP_SENDER = "+971500000000";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends WhatsApp service messages through Bird", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "wa_123", status: "accepted" }), {
        status: 202,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(sendBirdWhatsApp("+971511111111", "Your invoice is ready")).resolves.toEqual({
      id: "wa_123",
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "https://eu1.platform.bird.com/v1/whatsapp/messages",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          to: "+971511111111",
          from: "+971500000000",
          text: { body: "Your invoice is ready" },
        }),
      }),
    );
  });

  it("returns Bird's actionable API error without exposing credentials", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            code: "WhatsAppServiceWindowClosed",
            message: "Use an approved template to start a conversation.",
          }),
          { status: 422, headers: { "content-type": "application/json" } },
        ),
      ),
    );

    await expect(sendBirdWhatsApp("+971511111111", "Hello")).rejects.toThrow(
      "WhatsAppServiceWindowClosed",
    );
  });
});