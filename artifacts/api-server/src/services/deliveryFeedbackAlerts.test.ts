import { describe, expect, it, vi } from "vitest";
import { queueDeliveryFeedbackAlert } from "./deliveryFeedbackAlerts.js";

function transaction(config?: unknown) {
  const onConflictDoNothing = vi.fn().mockResolvedValue(undefined);
  const values = vi.fn().mockReturnValue({ onConflictDoNothing });
  const tx = {
    select: () => ({ from: () => ({ where: () => ({
      limit: async () => config === undefined ? [] : [{ notifications: { feedback_alert: config } }],
    }) }) }),
    insert: vi.fn().mockReturnValue({ values }),
  };
  return { tx, values, onConflictDoNothing };
}
type Transaction = Parameters<typeof queueDeliveryFeedbackAlert>[0];
const tenant = "00000000-0000-4000-8000-000000000001";
const job = "00000000-0000-4000-8000-000000000002";
const feedback = { rating: 2, submittedAt: "2026-12-05T00:00:00.000Z" };

describe("low experience alert opt-in policy", () => {
  it.each([
    undefined, null, {}, { enabled: false, threshold: 2 },
    { enabled: "true", threshold: 2 }, { enabled: true, threshold: 0 },
    { enabled: true, threshold: 6 }, { enabled: true, threshold: 2.5 },
    { enabled: true, threshold: 1 },
  ])("does not alert with absent, disabled, invalid or below-rating configuration: %j", async config => {
    const { tx } = transaction(config);
    await queueDeliveryFeedbackAlert(tx as unknown as Transaction, tenant, job, feedback);
    expect(tx.insert).not.toHaveBeenCalled();
  });
  it("includes the threshold boundary, scopes the job, and uses a stable conflict-safe alert ID", async () => {
    const { tx, values, onConflictDoNothing } = transaction({ enabled: true, threshold: 2 });
    await queueDeliveryFeedbackAlert(tx as unknown as Transaction, tenant, job, feedback);
    await queueDeliveryFeedbackAlert(tx as unknown as Transaction, tenant, job, feedback);
    expect(values.mock.calls[0][0]).toEqual(expect.objectContaining({
      tenant_id: tenant, job_id: job, type: "delivery_feedback_alert", note: JSON.stringify(feedback),
    }));
    expect(values.mock.calls[0][0].id).toBe(values.mock.calls[1][0].id);
    expect(onConflictDoNothing).toHaveBeenCalledTimes(2);
  });
});
