import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";

const { queue, drain, enabled } = vi.hoisted(() => ({
  queue: vi.fn().mockResolvedValue(undefined),
  drain: vi.fn().mockResolvedValue(undefined), enabled: vi.fn().mockReturnValue(true),
}));
vi.mock("../services/slackAlerts.js", () => ({
  queueSlackAlert: queue, drainSlackAlerts: drain, slackAlertsEnabled: enabled,
  productionOrigin: () => "https://www.ceeda.me",
}));
import router, { referralHost } from "./websiteVisitors.js";

const app = express();
app.use(express.json(), cookieParser(), router);
const visit = () => request(app).post("/website-visitors").set("Origin", "https://www.ceeda.me").set("User-Agent", "Chrome/120");
beforeEach(() => { vi.clearAllMocks(); enabled.mockReturnValue(true); vi.stubEnv("SESSION_SECRET", "unit-test-only-visitor-signing-key"); });
afterEach(() => { vi.unstubAllEnvs(); });

describe("anonymous first website visit", () => {
  it("creates a signed secure cookie and only queues anonymous, allowlisted details", async () => {
    const response = await visit().send({ page: "/demo", referrer: "https://example.org/path?email=private", source: "campaign" });
    expect(response.status).toBe(204);
    const cookie = response.headers["set-cookie"][0];
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    const payload = queue.mock.calls[0][2];
    expect(payload.fields.Visitor).toContain("Anonymous browser");
    expect(payload.fields.Referral).toBe("example.org");
    expect(JSON.stringify(payload)).not.toContain("email=private");
  });
  it("uses the same deduplication key on refresh and public-page navigation", async () => {
    const first = await visit().send({ page: "/" });
    const key = queue.mock.calls[0][1];
    await visit().set("Cookie", first.headers["set-cookie"][0].split(";")[0]).send({ page: "/pricing" });
    expect(queue.mock.calls[1][1]).toBe(key);
  });
  it("replaces forged visitor cookies instead of trusting client identity", async () => {
    await visit().set("Cookie", "ceeda_visitor=forged.identity").send({ page: "/" });
    expect(queue.mock.calls[0][1]).not.toContain("forged");
  });
  it("does not collect tenant pages, query strings or OAuth callback tokens", async () => {
    for (const page of ["/example/dashboard", "/demo?token=private", "/auth/google/callback"]) {
      expect((await visit().send({ page })).status).toBe(400);
    }
    expect(queue).not.toHaveBeenCalled();
  });
  it("rejects unrelated origins and skips development, bots and privacy opt-outs", async () => {
    expect((await request(app).post("/website-visitors").set("Origin", "https://other.invalid").send({ page: "/" })).status).toBe(403);
    await visit().set("DNT", "1").send({ page: "/" });
    await visit().set("Sec-GPC", "1").send({ page: "/" });
    await visit().set("User-Agent", "Googlebot").send({ page: "/" });
    enabled.mockReturnValue(false);
    await visit().send({ page: "/" });
    expect(queue).not.toHaveBeenCalled();
  });
  it("does not include referrer paths, queries, credentials or unsafe protocols", () => {
    expect(referralHost("https://user:pass@example.org/secret?token=private")).toBe("example.org");
    expect(referralHost("javascript:alert(1)")).toBe("Direct");
  });
});