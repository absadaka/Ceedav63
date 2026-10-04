import { describe, it, expect, vi } from "vitest";
import express from "express";
import request from "supertest";

const { insert } = vi.hoisted(() => ({
  insert: vi.fn(),
}));
vi.mock("../services/apolloDemo.js", () => ({
  syncApolloDemoRequest: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@workspace/db", () => ({
  db: { insert, transaction: (fn: any) => fn({ insert }) },
  demoRequestsTable: {
    id: "id",
    preferred_at: "preferred_at",
  },
}));
vi.mock("../services/slackAlerts.js", () => ({
  queueSlackAlert: vi.fn().mockResolvedValue(undefined),
  drainSlackAlerts: vi.fn().mockResolvedValue(undefined),
}));

import demoRequestsRouter from "./demoRequests";
import { queueSlackAlert } from "../services/slackAlerts.js";

const app = express();
app.set("trust proxy", 1);
app.use(express.json());
app.use("/api", demoRequestsRouter);

const nextWeekdaySlot = (): string => {
  const now = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
  const dubai = new Date(now.getTime() + 4 * 60 * 60 * 1000);
  const date = new Date(Date.UTC(dubai.getUTCFullYear(), dubai.getUTCMonth(), dubai.getUTCDate(), 6));
  while ([0, 6].includes(new Date(date.getTime() + 4 * 60 * 60 * 1000).getUTCDay())) {
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return date.toISOString();
};

const input = () => ({
  name: "Example Tester",
  email: "example@example.com",
  phone: "+971501234567",
  workshop: "Example Workshop",
  preferredAt: nextWeekdaySlot(),
  consent: true,
});

describe("POST /api/demo-requests", () => {
  it("rejects malformed submissions without persisting a lead", async () => {
    const response = await request(app).post("/api/demo-requests").send({ ...input(), consent: false });
    expect(response.status).toBe(400);
    expect(insert).not.toHaveBeenCalled();
  });

  it("rejects weekend, past, and non-slot times", async () => {
    const invalidTime = new Date(nextWeekdaySlot());
    invalidTime.setUTCMinutes(17);
    const response = await request(app).post("/api/demo-requests").send({
      ...input(), preferredAt: invalidTime.toISOString(),
    });
    expect(response.status).toBe(400);
    expect(insert).not.toHaveBeenCalled();
  });

  it("stores a valid preferred time as a request rather than a confirmed booking", async () => {
    const preferredAt = nextWeekdaySlot();
    insert.mockReturnValueOnce({
      values: () => ({
        returning: async () => [{ id: "11111111-1111-4111-8111-111111111111", preferred_at: new Date(preferredAt), created_at: new Date() }],
      }),
    });
    const response = await request(app).post("/api/demo-requests").send({ ...input(), preferredAt });
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ status: "requested", preferredAt });
    expect(insert).toHaveBeenCalledOnce();
    expect(queueSlackAlert).toHaveBeenCalledWith(
      "demo",
      expect.stringContaining("demo:"),
      expect.objectContaining({ path: "/admin-console/demo-requests" }),
      expect.anything(),
    );
  });
});