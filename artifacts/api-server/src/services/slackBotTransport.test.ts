import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { postSlackBotMessage, slackAlertTransport, validateSlackBotConfiguration } from "./slackBotTransport.js";

const fetchMock = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SLACK_ALERT_TRANSPORT", "");
  vi.stubEnv("SLACK_BOT_TOKEN", "");
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("CEEDA's separate Slack bot transport", () => {
  it("defaults to the existing connector until explicitly switched", () => {
    vi.stubEnv("SLACK_ALERT_TRANSPORT", undefined);
    expect(slackAlertTransport()).toBe("connector");
    vi.stubEnv("SLACK_ALERT_TRANSPORT", "bot");
    expect(slackAlertTransport()).toBe("bot");
  });
  it("rejects unknown transport configurations", () => {
    expect(slackAlertTransport).toThrow("SLACK_ALERT_TRANSPORT");
  });
  it.each(["", "xoxp-test-only-user-token", "xapp-test-only-app-token"])("rejects a non-bot credential without sending it", async (token) => {
    vi.stubEnv("SLACK_BOT_TOKEN", token);
    expect(validateSlackBotConfiguration).toThrow("SLACK_BOT_TOKEN");
    await expect(postSlackBotMessage({ text: "test" })).rejects.toThrow("SLACK_BOT_TOKEN");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("sends the existing message and deduplication ID through the bot with a bounded timeout", async () => {
    vi.stubEnv("SLACK_BOT_TOKEN", "xoxb-test-only-not-a-real-token");
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, ts: "1.2" })));
    const message = { channel: "C_TEST", text: "<@U_TEST> Test", client_msg_id: "test-id" };
    const response = await postSlackBotMessage(message);
    expect(response.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith("https://slack.com/api/chat.postMessage", expect.objectContaining({
      method: "POST",
      body: JSON.stringify(message),
      signal: expect.any(AbortSignal),
    }));
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer xoxb-test-only-not-a-real-token");
  });
});