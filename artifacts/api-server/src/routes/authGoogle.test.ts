import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GOOGLE_STATE_TTL_MS } from "../lib/googleOAuthState.js";

const mocks = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  issueAdminCookie: vi.fn(),
}));
vi.mock("@workspace/db", () => ({
  db: { select: mocks.select, insert: mocks.insert, update: mocks.update },
  usersTable: {}, tenantsTable: {}, sessionsTable: {},
}));
vi.mock("drizzle-orm", () => ({ eq: vi.fn(), and: vi.fn(), isNull: vi.fn() }));
vi.mock("./admin.js", () => ({ issueAdminSessionCookie: mocks.issueAdminCookie }));
vi.mock("../lib/authCache.js", () => ({ invalidateUser: vi.fn() }));

import router from "./authGoogle.js";

const app = express();
// Supertest otherwise uses a random loopback host, unlike the public origin.
app.use((req, _res, next) => {
  if (req.headers.host?.startsWith("127.0.0.1:")) req.headers.host = "app.example.test";
  next();
});
app.use(cookieParser());
app.use("/api", router);
const fetchMock = vi.fn();

async function start(tenant = "my-workshop", mode = "login") {
  const response = await request(app).get("/api/auth/google").query({ tenant, mode });
  expect(response.status).toBe(302);
  const state = new URL(response.headers.location).searchParams.get("state")!;
  const cookies = response.headers["set-cookie"] as unknown as string[];
  return { state, cookie: cookies[0].split(";")[0], response };
}

function expectRejected(response: request.Response) {
  expect(response.status).toBe(302);
  const target = new URL(response.headers.location);
  expect(target.pathname).toBe("/auth");
  expect(target.searchParams.get("google_error")).toContain("start sign-in again");
  expect(response.headers["cache-control"]).toBe("no-store");
  expect(response.headers["set-cookie"][0]).toContain("Expires=Thu, 01 Jan 1970");
  expect(fetchMock).not.toHaveBeenCalled();
  expect(mocks.select).not.toHaveBeenCalled();
  expect(mocks.insert).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
  expect(mocks.issueAdminCookie).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("REPLIT_DEPLOYMENT", "");
  vi.stubEnv("GOOGLE_CLIENT_ID", "test-client");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "test-secret");
  vi.stubEnv("APP_URL", "https://app.example.test");
  vi.stubEnv("API_URL", "https://app.example.test");
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Google OAuth browser binding", () => {
  it.each(["register", "login"])("moves %s to the callback host before setting state", async (mode) => {
    const response = await request(app).get("/api/auth/google")
      .set("Host", "another.example.test")
      .query({ mode, tenant: "my-workshop", unrelated: "ignored" });
    expect(response.status).toBe(302);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["set-cookie"]).toBeUndefined();
    const target = new URL(response.headers.location);
    expect(target.origin).toBe("https://app.example.test");
    expect(target.pathname).toBe("/api/auth/google");
    expect(Object.fromEntries(target.searchParams)).toEqual({ mode, tenant: "my-workshop" });

    const started = await request(app).get(`${target.pathname}${target.search}`)
      .set("Host", target.host);
    const google = new URL(started.headers.location);
    expect(google.hostname).toBe("accounts.google.com");
    expect(new URL(google.searchParams.get("redirect_uri")!).host).toBe(target.host);
    expect(started.headers["set-cookie"][0]).toContain("HttpOnly");
    const callback = await request(app).get("/api/auth/google/callback")
      .set("Host", target.host)
      .set("Cookie", started.headers["set-cookie"][0].split(";")[0])
      .query({ state: google.searchParams.get("state"), error: "access_denied" });
    expect(new URL(callback.headers.location).pathname).toBe("/my-workshop/login");
    expect(new URL(callback.headers.location).searchParams.get("google_error")).toContain("cancelled");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns production users to the main website without changing the registered callback", async () => {
    vi.stubEnv("REPLIT_DEPLOYMENT", "1");
    vi.stubEnv("APP_URL", "https://legacy.example.test");
    const { state, cookie, response } = await start();
    expect(new URL(response.headers.location).searchParams.get("redirect_uri"))
      .toBe("https://app.example.test/api/auth/google/callback");
    const callback = await request(app).get("/api/auth/google/callback")
      .set("Cookie", cookie).query({ state, error: "access_denied" });
    expect(new URL(callback.headers.location).origin).toBe("https://www.getceeda.com");
  });

  it("issues unique states in short-lived, HttpOnly, SameSite=Lax cookies", async () => {
    const first = await start();
    const second = await start();
    expect(first.state).not.toBe(second.state);
    expect(decodeURIComponent(first.cookie.split("=")[1])).toBe(first.state);
    const cookie = first.response.headers["set-cookie"][0];
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Max-Age=600");
    expect(cookie).not.toContain("Domain=");
    expect(first.response.headers["cache-control"]).toBe("no-store");
  });

  it("uses a Secure host-prefixed cookie in production and clears the same cookie", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { state, cookie, response } = await start();
    expect(cookie).toMatch(/^__Host-ceeda_google_oauth=/);
    expect(response.headers["set-cookie"][0]).toContain("Secure");
    expect(response.headers["set-cookie"][0]).toContain("Path=/");
    const callback = await request(app).get("/api/auth/google/callback")
      .set("Cookie", cookie).query({ state, error: "access_denied" });
    expect(callback.headers["set-cookie"][0]).toMatch(/^__Host-ceeda_google_oauth=/);
    expect(callback.headers["set-cookie"][0]).toContain("Secure");
  });

  it("rejects an attacker's callback opened in a different browser", async () => {
    const attacker = await start();
    expectRejected(await request(app).get("/api/auth/google/callback")
      .query({ state: attacker.state, code: "attacker-code" }));
    const victim = await start();
    expectRejected(await request(app).get("/api/auth/google/callback")
      .set("Cookie", victim.cookie).query({ state: attacker.state, code: "attacker-code" }));
  });

  it.each(["missing", "empty", "malformed", "duplicate", "altered", "altered-nonce"])(
    "rejects %s state before token exchange or database writes", async (kind) => {
      const { cookie, state } = await start();
      let query = `code=unused&state=${encodeURIComponent(state)}`;
      if (kind === "missing") query = "code=unused";
      if (kind === "empty") query = "code=unused&state=";
      if (kind === "malformed") query = "code=unused&state=not-json.nonce";
      if (kind === "duplicate") query += "&state=second-state";
      if (kind === "altered") {
        const payload = Buffer.from(JSON.stringify({ tenant: "attacker", mode: "register" })).toString("base64url");
        query = `code=unused&state=${payload}.${state.split(".")[1]}`;
      }
      if (kind === "altered-nonce") query = `code=unused&state=${state.slice(0, -1)}z`;
      expectRejected(await request(app).get(`/api/auth/google/callback?${query}`).set("Cookie", cookie));
    },
  );

  it("enforces expiration even if the browser sends an expired cookie", async () => {
    const { cookie, state } = await start();
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + GOOGLE_STATE_TTL_MS + 1);
    try {
      expectRejected(await request(app).get("/api/auth/google/callback")
        .set("Cookie", cookie).query({ state, code: "expired" }));
    } finally {
      vi.mocked(Date.now).mockRestore();
    }
  });

  it("rejects a replaced attempt rather than accepting any browser's nonce", async () => {
    const old = await start();
    const current = await start();
    expectRejected(await request(app).get("/api/auth/google/callback")
      .set("Cookie", current.cookie).query({ state: old.state, code: "old-code" }));
  });

  it("consumes a cancelled attempt and rejects a replay in the same browser", async () => {
    const browser = request.agent(app);
    const response = await browser.get("/api/auth/google").query({ tenant: "workshop" });
    const state = new URL(response.headers.location).searchParams.get("state")!;
    const cancelled = await browser.get("/api/auth/google/callback").query({ state, error: "access_denied" });
    expect(new URL(cancelled.headers.location).pathname).toBe("/workshop/login");
    expect(fetchMock).not.toHaveBeenCalled();
    expectRejected(await browser.get("/api/auth/google/callback").query({ state, code: "replayed" }));
  });

  it("does not use untrusted tenant context for a denial redirect", async () => {
    const { state } = await start("attacker-workshop");
    expectRejected(await request(app).get("/api/auth/google/callback")
      .query({ state, error: "access_denied" }));
  });

  it("consumes state when the authorization code is missing", async () => {
    const browser = request.agent(app);
    const response = await browser.get("/api/auth/google");
    const state = new URL(response.headers.location).searchParams.get("state")!;
    await browser.get("/api/auth/google/callback").query({ state });
    expectRejected(await browser.get("/api/auth/google/callback").query({ state, code: "unused" }));
  });

  it.each(["tenant", "platform", "register"])("preserves the valid %s flow", async (kind) => {
    const user = {
      id: "user-1", email: "user@example.test", name: "Test User",
      role: kind === "platform" ? "platform_admin" : "owner",
      is_active: true, password_change_required: false,
      tenant_id: kind === "platform" ? null : "tenant-1",
    };
    const limit = vi.fn()
      .mockResolvedValueOnce(kind === "register" ? [] : [user])
      .mockResolvedValueOnce(kind === "register" ? [] : [{
        id: "tenant-1", slug: "my-workshop", status: "active",
      }]);
    mocks.select.mockReturnValue({ from: () => ({ where: () => ({ limit }) }) });
    mocks.insert.mockReturnValue({ values: vi.fn().mockResolvedValue(undefined) });
    mocks.update.mockReturnValue({ set: () => ({ where: vi.fn().mockResolvedValue(undefined) }) });
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: "access-token" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: "google-1", email: user.email, name: user.name }) });
    const browser = request.agent(app);
    const response = await browser.get("/api/auth/google")
      .query({ tenant: kind === "tenant" ? "my-workshop" : "", mode: kind === "register" ? "register" : "login" });
    const state = new URL(response.headers.location).searchParams.get("state")!;
    const callback = await browser.get("/api/auth/google/callback").query({ state, code: "valid-code" });
    expect(callback.status).toBe(302);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const target = new URL(callback.headers.location);
    if (kind === "register") {
      expect(target.pathname).toBe("/register");
      expect(target.searchParams.has("google")).toBe(true);
      expect(mocks.insert).not.toHaveBeenCalled();
    } else {
      expect(target.pathname).toBe("/auth/google/callback");
      const session = JSON.parse(Buffer.from(target.searchParams.get("session")!, "base64url").toString());
      expect(session.userId).toBe(user.id);
      expect(session.sessionToken).toMatch(/^[a-f0-9]{64}$/);
      expect(session.tenantSlug).toBe(kind === "tenant" ? "my-workshop" : "");
      expect(mocks.insert).toHaveBeenCalledTimes(1);
      expect(mocks.issueAdminCookie).toHaveBeenCalledTimes(kind === "platform" ? 1 : 0);
    }
    // The browser no longer has the binding cookie after a completed callback.
    fetchMock.mockClear();
    mocks.select.mockClear();
    mocks.insert.mockClear();
    mocks.update.mockClear();
    mocks.issueAdminCookie.mockClear();
    expectRejected(await browser.get("/api/auth/google/callback").query({ state, code: "replayed" }));
  });
});
