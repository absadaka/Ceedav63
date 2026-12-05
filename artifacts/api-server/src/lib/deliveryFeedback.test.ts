import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDeliveryFeedbackToken, verifyDeliveryFeedbackToken, deliveryFeedbackInput } from "./deliveryFeedback.js";

const job = "00000000-0000-4000-8000-000000000001";
const tenant = "00000000-0000-4000-8000-000000000002";
const handover = "2026-12-05T12:00:00.000Z";
beforeEach(() => { vi.stubEnv("SESSION_SECRET", "test-feedback-secret"); });
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });
describe("delivery feedback capabilities", () => {
  it("binds the token to one tenant, job and signed handover", () => {
    const token = createDeliveryFeedbackToken(job, tenant, handover);
    expect(verifyDeliveryFeedbackToken(token)).toMatchObject({ purpose: "delivery-feedback", jobId: job, tenantId: tenant, handoverAt: handover });
    const [encoded, sig] = token.split(".");
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString());
    payload.tenantId = job;
    expect(verifyDeliveryFeedbackToken(`${Buffer.from(JSON.stringify(payload)).toString("base64url")}.${sig}`)).toBeNull();
    expect(verifyDeliveryFeedbackToken(`${token}x`)).toBeNull();
    expect(verifyDeliveryFeedbackToken(`${token}.extra`)).toBeNull();
  });
  it("expires after thirty days and fails closed without a secret", () => {
    vi.useFakeTimers();
    const token = createDeliveryFeedbackToken(job, tenant, handover);
    vi.advanceTimersByTime(30 * 24 * 60 * 60_000 + 1);
    expect(verifyDeliveryFeedbackToken(token)).toBeNull();
    vi.stubEnv("SESSION_SECRET", "");
    expect(verifyDeliveryFeedbackToken(token)).toBeNull();
    expect(() => createDeliveryFeedbackToken(job, tenant, handover)).toThrow();
  });
  it("accepts form ratings but rejects missing, fractional and out-of-range values", () => {
    for (const rating of ["1", "2", "3", "4", "5"]) expect(deliveryFeedbackInput.parse({ rating }).rating).toBe(Number(rating));
    for (const rating of [undefined, "", "0", "6", "1.5", "no"]) expect(deliveryFeedbackInput.safeParse({ rating }).success).toBe(false);
    expect(deliveryFeedbackInput.safeParse({ rating: 5, feedback: "x".repeat(1001) }).success).toBe(false);
  });
});
