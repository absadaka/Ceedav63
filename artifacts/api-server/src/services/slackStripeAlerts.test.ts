import { describe, it, expect, vi, beforeEach } from "vitest";

const { queue, enabled, limit, select } = vi.hoisted(() => ({
  queue: vi.fn().mockResolvedValue(undefined), enabled: vi.fn().mockReturnValue(true),
  limit: vi.fn(), select: vi.fn(),
}));
vi.mock("@workspace/db", () => ({
  db: { select }, tenantsTable: { id: "id", stripe_customer_id: "customer", stripe_subscription_id: "sub" },
  invoicesTable: { id: "id" }, quotationsTable: { id: "id" }, clientsTable: { id: "id", name: "name", email: "email", phone: "phone" },
}));
vi.mock("./slackAlerts.js", () => ({ queueSlackAlert: queue, slackAlertsEnabled: enabled }));
import { queueStripeAlerts, stripeAmount } from "./slackStripeAlerts.js";
const tenant = { id: "tenant-id", slug: "example", name: "Example Workshop", plan: "business", email: "example@example.invalid" };
const event = (type: string, object: any, extra: any = {}) => ({
  id: "evt_example", created: 1791072000, type, livemode: true, data: { object }, ...extra,
});
const stripe = { checkout: { sessions: { list: vi.fn() } }, paymentIntents: { retrieve: vi.fn() } };
beforeEach(() => {
  vi.clearAllMocks(); enabled.mockReturnValue(true);
  limit.mockResolvedValue([tenant]);
  select.mockReturnValue({ from: () => ({ where: () => ({ limit }) }) });
});
describe("production Stripe alert selection", () => {
  it("ignores test-mode events and disabled notifications", async () => {
    await queueStripeAlerts(event("invoice.paid", { amount_paid: 100 }, { livemode: false }), stripe);
    enabled.mockReturnValue(false);
    await queueStripeAlerts(event("invoice.paid", { amount_paid: 100 }), stripe);
    expect(select).not.toHaveBeenCalled();
    expect(queue).not.toHaveBeenCalled();
  });
  it("deduplicates subscription creation and checkout using the subscription ID", async () => {
    await queueStripeAlerts(event("customer.subscription.created", {
      id: "sub_example", customer: "cus_example", status: "active",
      items: { data: [{ price: { unit_amount: 10000, currency: "aed", recurring: { interval: "month" } } }] },
    }), stripe);
    await queueStripeAlerts(event("checkout.session.completed", {
      id: "cs_example", mode: "subscription", customer: "cus_example", subscription: "sub_example", payment_status: "paid",
    }), stripe);
    expect(queue.mock.calls.map((call) => call[1])).toEqual(["subscription:sub_example", "subscription:sub_example"]);
    expect(queue.mock.calls[0][2].fields.Interval).toBe("month");
  });
  it("does not call a renewal, plan change or recovery from past_due a new subscription", async () => {
    await queueStripeAlerts(event("customer.subscription.updated", { id: "sub_example", status: "active", customer: "cus_example" }), stripe);
    expect(queue).not.toHaveBeenCalled();
  });
  it("alerts when an initially incomplete subscription becomes active", async () => {
    const value = event("customer.subscription.updated", { id: "sub_example", status: "active", customer: "cus_example" });
    value.data.previous_attributes = { status: "incomplete" };
    await queueStripeAlerts(value, stripe);
    expect(queue.mock.calls[0][0]).toBe("subscription");
  });
  it("sends paid invoices but skips zero-value trial invoices", async () => {
    await queueStripeAlerts(event("invoice.paid", { id: "in_trial", amount_paid: 0 }), stripe);
    expect(queue).not.toHaveBeenCalled();
    await queueStripeAlerts(event("invoice.paid", { id: "in_example", customer: "cus_example", amount_paid: 15000, currency: "aed", status: "paid" }), stripe);
    expect(queue.mock.calls[0][0]).toBe("payment_success");
    expect(queue.mock.calls[0][2].fields.Amount).toContain("150");
  });
  it("records separate collection attempts without sending card details", async () => {
    stripe.paymentIntents.retrieve.mockResolvedValue({ last_payment_error: { code: "card_declined", decline_code: "insufficient_funds", payment_method: { card: { number: "do-not-forward" } } } });
    const invoice = { id: "in_example", customer: "cus_example", amount_due: 10000, currency: "usd", payment_intent: "pi_example" };
    await queueStripeAlerts(event("invoice.payment_failed", { ...invoice, attempt_count: 1 }), stripe);
    await queueStripeAlerts(event("invoice.payment_failed", { ...invoice, attempt_count: 2 }), stripe);
    expect(queue.mock.calls[0][1]).not.toBe(queue.mock.calls[1][1]);
    expect(queue.mock.calls[0][2].fields.Reason).toBe("insufficient_funds");
    expect(JSON.stringify(queue.mock.calls)).not.toContain("do-not-forward");
  });
  it("ignores duplicate underlying recurring PaymentIntent failure events", async () => {
    stripe.checkout.sessions.list.mockResolvedValue({ data: [{ mode: "subscription" }] });
    await queueStripeAlerts(event("payment_intent.payment_failed", { id: "pi_example" }), stripe);
    expect(queue).not.toHaveBeenCalled();
  });
  it("only alerts paid Checkout sessions, and handles async completion", async () => {
    const session = { id: "cs_example", mode: "payment", customer: "cus_example", payment_intent: "pi_example", currency: "aed", amount_total: 10000 };
    await queueStripeAlerts(event("checkout.session.completed", { ...session, payment_status: "unpaid" }), stripe);
    expect(queue).not.toHaveBeenCalled();
    await queueStripeAlerts(event("checkout.session.async_payment_succeeded", { ...session, payment_status: "paid" }), stripe);
    expect(queue.mock.calls[0][0]).toBe("payment_success");
  });
  it("does not forward payments from unrelated Stripe customers", async () => {
    limit.mockResolvedValue([]);
    await queueStripeAlerts(event("invoice.paid", { id: "in_unrelated", customer: "cus_other", amount_paid: 100, currency: "usd" }), stripe);
    expect(queue).not.toHaveBeenCalled();
  });
  it("formats ordinary and zero-decimal currencies correctly", () => {
    expect(stripeAmount(10000, "aed")).toContain("100");
    expect(stripeAmount(10000, "jpy")).toContain("10,000");
  });
});