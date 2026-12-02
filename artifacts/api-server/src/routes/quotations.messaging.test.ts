import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const fixture = vi.hoisted(() => ({
  returning: vi.fn(), send: vi.fn(), history: vi.fn(),
}));
vi.mock("@workspace/db", async importOriginal => ({
  ...await importOriginal<typeof import("@workspace/db")>(),
  db: {
    update: () => ({ set: () => ({ where: () => ({ returning: fixture.returning }) }) }),
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ id: "quotation-fixture" }] }) }) }),
    execute: async () => ({ rows: [] }),
  },
}));
vi.mock("../lib/authCache.js", () => ({
  getCachedTenantBySlug: async () => ({ id: "tenant-fixture", name: "Fixture workshop" }),
}));
vi.mock("../lib/documentMessages", async importOriginal => ({
  ...await importOriginal<typeof import("../lib/documentMessages")>(),
  sendDocumentChannel: fixture.send,
  documentHistory: fixture.history,
}));
import router from "./quotations";

const app = express();
app.use(express.json(), router);
const privateError = 'Failed query: insert into "message_log" values ($1) params: private@example.invalid';
beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fixture.returning.mockResolvedValue([{
    id: "quotation-fixture", ref: "QT-fixture", status: "draft",
    client_id: null, vehicle_id: null, sent_at: new Date("2026-12-02T10:00:00Z"),
  }]);
  fixture.history.mockResolvedValue([]);
});
describe("quotation messaging error privacy", () => {
  it("does not expose the failed message-log insert or its parameters", async () => {
    fixture.send.mockRejectedValue(new Error(privateError));
    const result = await request(app).post("/quotation-fixture/send").send({ channels: ["email"] }).expect(500);
    expect(result.body).toEqual({ error: "Could not complete the quotation send. Check sent history before retrying." });
    expect(JSON.stringify(result.body)).not.toMatch(/Failed query|message_log|private@|params:/);
    expect(console.error).toHaveBeenCalledWith("POST /quotations/:id/send", expect.any(Error));
  });
  it("sanitizes earlier database errors too", async () => {
    fixture.returning.mockRejectedValue(new Error(privateError));
    const result = await request(app).post("/quotation-fixture/send").send({ channels: ["email"] }).expect(500);
    expect(result.body.error).not.toContain(privateError);
    expect(fixture.send).not.toHaveBeenCalled();
  });
  it("returns a safe history error and retains technical details in server logs", async () => {
    fixture.history.mockRejectedValue(new Error("Failed query: select from message_log"));
    const result = await request(app).get("/quotation-fixture/sent-history").expect(500);
    expect(result.body).toEqual({ error: "Could not load sent history" });
    expect(console.error).toHaveBeenCalledWith("GET /quotations/:id/sent-history", expect.any(Error));
  });
  it("returns history normally when the table is available", async () => {
    const result = await request(app).get("/quotation-fixture/sent-history").expect(200);
    expect(result.body).toEqual([]);
  });
  it("keeps explicit channel validation before any send", async () => {
    await request(app).post("/quotation-fixture/send").send({ channels: [] }).expect(400);
    expect(fixture.send).not.toHaveBeenCalled();
  });
});
