import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  insert: vi.fn(), update: vi.fn(), values: vi.fn(), returning: vi.fn(), set: vi.fn(), where: vi.fn(),
}));
vi.mock("@workspace/db", async importOriginal => {
  const original = await importOriginal<typeof import("@workspace/db")>();
  return { ...original, db: { insert: fake.insert, update: fake.update } };
});
import { selectedChannels, sendDocumentChannel } from "./documentMessages";
import { formatDocumentSendResult } from "../../../web-app/src/lib/documentSendResult";

beforeEach(() => {
  vi.resetAllMocks();
  fake.insert.mockReturnValue({ values: fake.values });
  fake.values.mockReturnValue({ returning: fake.returning });
  fake.returning.mockResolvedValue([{ id: "log-1" }]);
  fake.update.mockReturnValue({ set: fake.set });
  fake.set.mockReturnValue({ where: fake.where });
  fake.where.mockResolvedValue(undefined);
});
const context = { tenantId: "tenant", documentType: "invoice" as const, documentId: "document" };

describe("explicit document channels", () => {
  it("shows partial success without claiming both channels succeeded", () => {
    const results = [
      { channel: "whatsapp" as const, success: true, status: "sent" as const, recipient: "test", providerId: "bird", error: null, logId: "1" },
      { channel: "email" as const, success: false, status: "failed" as const, recipient: "test", providerId: null, error: "Sender domain is not verified", logId: "2" },
    ];
    expect(formatDocumentSendResult(results)).toBe("Sent by WhatsApp ✓ · Email failed: Sender domain is not verified");
    expect(formatDocumentSendResult(results.slice(0, 1))).toBe("Sent by WhatsApp ✓");
  });
  it.each([undefined, {}, { channels: [] }, { channels: ["sms"] }, { channels: { email: true } }, { channels: ["email", "email"] }])("rejects missing/invalid channels: %j", body => {
    expect(selectedChannels(body)).toBeNull();
  });
  it("never adds an unselected channel", () => {
    expect(selectedChannels({ channels: ["email"] })).toEqual({ email: true, whatsapp: false });
    expect(selectedChannels({ channels: ["whatsapp"] })).toEqual({ email: false, whatsapp: true });
    expect(selectedChannels({ channels: ["whatsapp", "email"] })).toEqual({ email: true, whatsapp: true });
  });
});
describe("durable per-channel attempts", () => {
  it("records intent before sending and saves the email provider id", async () => {
    const provider = vi.fn(async () => {
      expect(fake.values).toHaveBeenCalledWith(expect.objectContaining({ status: "pending", channel: "email", recipient: "test@example.invalid" }));
      return { success: true, id: "email-123" };
    });
    const result = await sendDocumentChannel(context, "email", "test@example.invalid", provider);
    expect(result).toMatchObject({ success: true, providerId: "email-123", error: null });
    expect(fake.set).toHaveBeenCalledWith({ status: "sent", provider_id: "email-123", error: null });
  });
  it("saves WhatsApp provider ids", async () => {
    const result = await sendDocumentChannel(context, "whatsapp", "+10000000000", async () => ({ success: true, sid: "bird-123" }));
    expect(result.providerId).toBe("bird-123");
  });
  it("records missing recipients without contacting a provider", async () => {
    const provider = vi.fn();
    const result = await sendDocumentChannel(context, "email", null, provider);
    expect(provider).not.toHaveBeenCalled();
    expect(result).toMatchObject({ success: false, status: "failed", error: "Customer has no email address" });
  });
  it("returns both results when one provider throws", async () => {
    const email = await sendDocumentChannel(context, "email", "test@example.invalid", async () => { throw new Error("Private provider internals"); });
    const whatsapp = await sendDocumentChannel(context, "whatsapp", "+10000000000", async () => ({ success: true, sid: "bird" }));
    expect(email.success).toBe(false);
    expect(email.error).not.toContain("Private");
    expect(whatsapp.success).toBe(true);
    expect(fake.insert).toHaveBeenCalledTimes(2);
  });
  it("retains actionable provider failure reasons", async () => {
    const result = await sendDocumentChannel(context, "email", "test@example.invalid", async () => ({ success: false, reason: "Sender domain is not verified" }));
    expect(result.error).toBe("Sender domain is not verified");
  });
  it("does not send if intent could not be stored", async () => {
    fake.returning.mockRejectedValue(new Error("Database unavailable"));
    const provider = vi.fn();
    await expect(sendDocumentChannel(context, "email", "test@example.invalid", provider)).rejects.toThrow("Database unavailable");
    expect(provider).not.toHaveBeenCalled();
  });
});
