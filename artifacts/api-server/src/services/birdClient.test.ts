import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendBirdWhatsApp } from "./birdClient";

describe("Bird messaging client", () => {
  beforeEach(() => {
    vi.stubEnv("REPLIT_DEPLOYMENT", "1");
    vi.stubEnv("DEVELOPMENT_OUTBOUND_MESSAGING", "");
    process.env.BIRD_ACCESS_KEY = "bk_eu1_test-key";
    process.env.BIRD_WHATSAPP_SENDER = "+971500000000";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("never contacts Bird from testing, even when credentials are configured", async () => {
    vi.stubEnv("REPLIT_DEPLOYMENT", "");
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    await expect(sendBirdWhatsApp("+971511111111", "Test")).rejects.toThrow("disabled_in_testing");
    expect(request).not.toHaveBeenCalled();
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
  it("sends an approved workspace template with the same idempotency key on retries", async () => {
    const fetchMock=vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({status:"active",available_languages:["en"]}),{status:200}))
      .mockResolvedValueOnce(new Response(JSON.stringify({id:"wam-template"}),{status:202}));
    vi.stubGlobal("fetch",fetchMock);
    await sendBirdWhatsApp("+971511111111","Demo",{template:{slug:"ceeda_quotation",parameters:["Demo","Example","QT-1","10 AED","https://example.invalid/a","https://example.invalid/r"]},idempotencyKey:"stable-id"});
    const payload=JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(payload.template.slug).toBe("ceeda_quotation");
    expect(payload.template.components[0].parameters).toHaveLength(6);
    expect(payload.text).toBeUndefined();
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe("stable-id");
  });
  it("reports missing approval when a free-form conversation window is closed",async()=>{
    vi.stubGlobal("fetch",vi.fn()
      .mockResolvedValueOnce(new Response("{}",{status:404}))
      .mockResolvedValueOnce(new Response(JSON.stringify({code:"E15044",message:"WhatsAppServiceWindowClosed"}),{status:422})));
    await expect(sendBirdWhatsApp("+971511111111","Demo",{template:{slug:"ceeda_booking_received",parameters:[]}}))
      .rejects.toThrow("whatsapp_template_not_approved");
  });
  it("names utility-template parameters exactly as authored in Bird", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({status:"active",available_languages:["en"]}),{status:200}))
      .mockResolvedValueOnce(new Response(JSON.stringify({id:"wam-named"}),{status:202}));
    vi.stubGlobal("fetch",fetchMock);
    await sendBirdWhatsApp("+971511111111","Demo",{
      template:{slug:"ceeda_booking_received",parameters:["Alex"],parameterNames:["customer_name"]},
    });
    const payload=JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(payload.template.components[0].parameters).toEqual([{type:"text",text:"Alex",name:"customer_name"}]);
  });
});