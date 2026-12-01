import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("../services/email", () => ({ sendPlatformEmail: send }));
import contactRouter from "./contact";

function app() {
  const instance = express();
  instance.use(express.json());
  instance.use((req, _res, next) => {
    req.log = { warn: vi.fn(), error: vi.fn() } as any;
    next();
  });
  instance.use("/api", contactRouter);
  return instance;
}
const input = { name: "Test Sender", email: "sender@example.invalid", subject: "Question", message: "Tell me more about Ceeda.", consent: true };
beforeEach(() => send.mockReset().mockResolvedValue({ success: true, id: "test-id" }));
describe("contact enquiries", () => {
  it("sends only to the fixed inbox and escapes message content", async () => {
    const response = await request(app()).post("/api/contact").send({ ...input, message: "<script>alert(1)</script>", to: "other@example.invalid" });
    expect(response.status).toBe(200);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      to: "info@ceeda.me", replyTo: input.email,
      html: expect.stringContaining("&lt;script&gt;"),
    }));
  });
  it("rejects missing consent and invalid email without sending", async () => {
    expect((await request(app()).post("/api/contact").send({ ...input, consent: false })).status).toBe(400);
    expect((await request(app()).post("/api/contact").send({ ...input, email: "bad" })).status).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });
  it("does not send honeypot submissions", async () => {
    expect((await request(app()).post("/api/contact").send({ ...input, website: "spam" })).status).toBe(200);
    expect(send).not.toHaveBeenCalled();
  });
  it("reports delivery failures instead of claiming success", async () => {
    send.mockResolvedValue({ success: false, reason: "outgoing_email_disabled_in_testing" });
    expect((await request(app()).post("/api/contact").send(input)).status).toBe(503);
  });
});
