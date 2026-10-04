import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

const { proxy, execute, query } = vi.hoisted(() => ({
  proxy: vi.fn(), execute: vi.fn().mockResolvedValue({ rows: [] }), query: vi.fn(),
}));
vi.mock("@replit/connectors-sdk", () => ({ ReplitConnectors: class { proxy = proxy; } }));
vi.mock("@workspace/db", () => ({ db: { execute }, pool: { query } }));
vi.mock("../lib/logger.js", () => ({ logger: { warn: vi.fn(), error: vi.fn() } }));
import {
  buildSlackMessage, postSlackMessage, queueSlackAlert, drainSlackAlerts, cleanAlertText,
  slackChannels, slackAlertsEnabled, productionOrigin,
} from "./slackAlerts.js";

const payload = () => ({
  title: "CEEDA production — Example event",
  fields: { Customer: "Example Customer", Email: "example@example.invalid", Amount: "AED 100", Missing: null },
  occurredAt: "2026-10-04T10:00:00Z", path: "/demo",
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("SLACK_NOTIFICATIONS_ENABLED", "true");
  vi.stubEnv("SLACK_PRODUCTION_URL", "https://www.ceeda.me");
  vi.stubEnv("SLACK_ALERT_MENTION_USER_ID", "U0BS0RHLPBK");
  vi.stubEnv("SLACK_ALERT_TRANSPORT", "connector");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("Slack alert safety and formatting", () => {
  it("has six separate destinations and relevant details with Dubai time", () => {
    expect(new Set(Object.values(slackChannels)).size).toBe(6);
    const message = buildSlackMessage("demo", payload());
    expect(message.channel).toBe(slackChannels.demo);
    expect(message.text).toContain("example@example.invalid");
    expect(message.text).toContain("14:00:00");
    expect(message.text).not.toContain("Missing");
    expect(JSON.stringify(message.blocks)).toContain("https://www.ceeda.me/demo");
    expect(message.mrkdwn).toBe(true);
    expect(message.unfurl_links).toBe(false);
  });
  it("redacts labeled credentials and full card numbers and escapes mention markup", () => {
    expect(cleanAlertText("password=abc token=def Bearer ghij 4111 1111 1111 1111")).not.toMatch(/abc|def|ghij|4111/);
    const message = buildSlackMessage("support", { ...payload(), fields: { Subject: "<@U123> <!channel>" } });
    expect(message.text).toContain("<@U0BS0RHLPBK>");
    expect(message.text).toContain("&lt;@U123&gt; &lt;!channel&gt;");
    expect(message.text).not.toContain("<@U123>");
    expect(message.text).not.toContain("<!channel>");
    expect(message.blocks[2]).toMatchObject({ text: { type: "plain_text" } });
  });
  it.each(Object.keys(slackChannels) as (keyof typeof slackChannels)[])("mentions the configured admin for %s events", (kind) => {
    const message = buildSlackMessage(kind, payload());
    expect(message.text.startsWith("<@U0BS0RHLPBK>\n")).toBe(true);
    expect(message.blocks[1]).toMatchObject({
      type: "section", text: { type: "mrkdwn", text: "Notify: <@U0BS0RHLPBK>", verbatim: true },
    });
    expect(message.parse).toBe("none");
  });
  it.each(["", "admin.ceeda", "U123> <!channel", "!channel"])("rejects an invalid mention recipient %s", (value) => {
    vi.stubEnv("SLACK_ALERT_MENTION_USER_ID", value);
    expect(() => buildSlackMessage("demo", payload())).toThrow("SLACK_ALERT_MENTION_USER_ID");
  });
  it("requires production and an explicit enable flag", async () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(slackAlertsEnabled()).toBe(false);
    await queueSlackAlert("visitor", "test", payload());
    await drainSlackAlerts();
    expect(execute).not.toHaveBeenCalled();
    expect(proxy).not.toHaveBeenCalled();
  });
  it("rejects missing or insecure production links", () => {
    vi.stubEnv("SLACK_PRODUCTION_URL", "");
    expect(productionOrigin).toThrow();
    vi.stubEnv("SLACK_PRODUCTION_URL", "http://example.invalid");
    expect(productionOrigin).toThrow();
  });
  it("durably queues with a unique event key and sanitizes before storage", async () => {
    await queueSlackAlert("support", "support:example", { ...payload(), fields: { Subject: "token=sensitive" } });
    const statement = new PgDialect().sqlToQuery(execute.mock.calls[0][0]);
    expect(statement.sql).toContain("ON CONFLICT (event_key) DO NOTHING");
    expect(statement.params).toContain("support:example");
    expect(statement.params.join()).not.toContain("sensitive");
  });
  it("does not leak payloads from database errors into application logs", async () => {
    execute.mockRejectedValueOnce(new Error("Failed SQL params: example@example.invalid"));
    await expect(queueSlackAlert("demo", "demo:example", payload()))
      .rejects.toThrow("Slack notification could not be queued");
  });
});

describe("Slack authenticated transport and retries", () => {
  it("uses the separate bot when configured, preserving admin mentions", async () => {
    vi.stubEnv("SLACK_ALERT_TRANSPORT", "bot");
    vi.stubEnv("SLACK_BOT_TOKEN", "xoxb-test-only-not-a-real-token");
    const botFetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, ts: "bot.123" })));
    vi.stubGlobal("fetch", botFetch);
    expect(await postSlackMessage("demo", payload(), "bot-alert-id")).toBe("bot.123");
    expect(proxy).not.toHaveBeenCalled();
    const message = JSON.parse(botFetch.mock.calls[0][1].body);
    expect(message.channel).toBe(slackChannels.demo);
    expect(message.text).toContain("<@U0BS0RHLPBK>");
    expect(message.client_msg_id).toBe("bot-alert-id");
  });
  it("does not silently switch back to the personal account if bot access fails", async () => {
    vi.stubEnv("SLACK_ALERT_TRANSPORT", "bot");
    vi.stubEnv("SLACK_BOT_TOKEN", "xoxb-test-only-not-a-real-token");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({
      ok: false, error: "not_in_channel",
    }))));
    await expect(postSlackMessage("demo", payload())).rejects.toThrow("not_in_channel");
    expect(proxy).not.toHaveBeenCalled();
  });
  it("posts through the connector and checks the Slack success envelope", async () => {
    proxy.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, ts: "123.456" })));
    expect(await postSlackMessage("payment_success", payload(), "alert-id")).toBe("123.456");
    expect(proxy).toHaveBeenCalledWith("slack", "/chat.postMessage", expect.objectContaining({ method: "POST" }));
    expect(JSON.parse(proxy.mock.calls[0][2].body).client_msg_id).toBe("alert-id");
  });
  it("rejects HTTP 200 with a Slack API error", async () => {
    proxy.mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: "not_in_channel" })));
    await expect(postSlackMessage("demo", payload())).rejects.toThrow("not_in_channel");
  });
  it("retains rate-limit retry information", async () => {
    proxy.mockResolvedValueOnce(new Response("rate limited", { status: 429, headers: { "retry-after": "75" } }));
    await expect(postSlackMessage("demo", payload())).rejects.toMatchObject({ code: "HTTP_429", retryAfter: 75 });
  });
  it("claims queue rows safely and clears delivered customer payloads", async () => {
    query.mockResolvedValueOnce({ rows: [{ id: "row-id", kind: "demo", payload: payload(), attempts: 1 }] })
      .mockResolvedValueOnce({ rows: [] });
    proxy.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, ts: "123.456" })));
    await drainSlackAlerts();
    expect(query.mock.calls[0][0]).toContain("FOR UPDATE SKIP LOCKED");
    expect(query.mock.calls[1][0]).toContain("payload = '{}'::jsonb");
  });
  it("keeps failed deliveries queued with backoff, without logging customer content", async () => {
    query.mockResolvedValueOnce({ rows: [{ id: "row-id", kind: "demo", payload: payload(), attempts: 2 }] })
      .mockResolvedValueOnce({ rows: [] });
    proxy.mockResolvedValueOnce(new Response("failed", { status: 503 }));
    await drainSlackAlerts();
    expect(query.mock.calls[1][1]).toEqual(["row-id", 60, "HTTP_503"]);
  });
});