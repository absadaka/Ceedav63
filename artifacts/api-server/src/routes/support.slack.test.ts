import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

const { queue, drain, transaction, insert, update } = vi.hoisted(() => ({
  queue: vi.fn().mockResolvedValue(undefined), drain: vi.fn().mockResolvedValue(undefined),
  transaction: vi.fn(), insert: vi.fn(), update: vi.fn(),
}));
vi.mock("@workspace/db", () => ({
  db: { transaction }, tenantsTable: {}, usersTable: {},
  supportTicketsTable: { id: "id" }, supportTicketMessagesTable: {},
}));
vi.mock("../services/slackAlerts.js", () => ({ queueSlackAlert: queue, drainSlackAlerts: drain }));
import router from "./support.js";

const app = express();
app.use(express.json());
app.use((req: any, _res, next) => {
  req.tenant = { id: "tenant-example", name: "Example Workshop", slug: "example" };
  req.user = { id: "user-example", name: "Example User", email: "example@example.invalid" };
  next();
});
app.use(router);
beforeEach(() => {
  vi.clearAllMocks();
  const ticket = { id: "ticket-example", seq: 1, ref: "TK-1001", status: "open", created_at: new Date("2026-10-04T10:00:00Z") };
  insert.mockReturnValue({ values: () => ({ returning: async () => [ticket] }) });
  update.mockReturnValue({ set: () => ({ where: () => ({ returning: async () => [ticket] }) }) });
  transaction.mockImplementation((fn) => fn({ insert, update }));
});
describe("support-case Slack trigger", () => {
  it("queues customer, case and priority details in the case-creation transaction", async () => {
    const response = await request(app).post("/support/tickets").send({
      subject: "Example issue", description: "Please help with this example issue.", priority: "high", category: "technical",
    });
    expect(response.status).toBe(201);
    expect(queue).toHaveBeenCalledOnce();
    const [kind, key, payload, tx] = queue.mock.calls[0];
    expect(kind).toBe("support");
    expect(key).toBe("support:ticket-example");
    expect(payload.fields).toMatchObject({ Customer: "Example User", Email: "example@example.invalid", Case: "TK-1001", Priority: "high" });
    expect(payload.path).toBe("/example/settings/support");
    expect(tx.insert).toBe(insert);
    expect(drain).toHaveBeenCalledOnce();
  });
  it("does not alert on rejected submissions", async () => {
    const response = await request(app).post("/support/tickets").send({ subject: "no", description: "too short" });
    expect(response.status).toBe(400);
    expect(transaction).not.toHaveBeenCalled();
    expect(queue).not.toHaveBeenCalled();
  });
});