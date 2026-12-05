import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const create = vi.hoisted(() => vi.fn(async (_input: unknown) => ({ choices: [{ message: { content: "The engine oil was replaced." } }] })));
vi.mock("openai", () => ({
  default: class { chat = { completions: { create } }; },
}));
import { summarizeExpressWork, summarizeReport } from "./reportSummary.js";
import type { ReportBody } from "../lib/completionReportSchema.js";

beforeEach(() => {
  vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "synthetic-test-key");
  vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://example.invalid");
  create.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("AI workshop category context", () => {
  it("provides categories as background, not evidence of Express work performed", async () => {
    await summarizeExpressWork([{ description: "Engine oil replacement", qty: "1" }], "Fixture vehicle", [], ["EV & Hybrid Specialists"]);
    const input = create.mock.calls[0][0] as { messages: { role: string; content: string }[] };
    expect(input.messages[1].content).toContain("background only, not evidence of work performed");
    expect(input.messages[1].content).toContain("EV & Hybrid Specialists");
    expect(input.messages[1].content).toContain("Engine oil replacement x1");
    expect(input.messages[0].content).toContain("do not invent work");
  });
  it("provides categories alongside recorded Job Card facts", async () => {
    const body = {
      tasks: [{ description: "Engine oil replacement", status: "completed" }],
      parts: [], inspections: [], findings: [],
    } as unknown as ReportBody;
    await summarizeReport(body, "Fixture vehicle", ["General Auto Repair", "Auto Mechanical"]);
    const input = create.mock.calls[0][0] as { messages: { content: string }[] };
    expect(input.messages[1].content).toContain("General Auto Repair, Auto Mechanical");
    expect(input.messages[1].content).toContain("Engine oil replacement: completed");
  });
  it("keeps existing workshops without categories supported", async () => {
    await summarizeExpressWork([{ description: "Oil service", qty: "1" }], "Fixture vehicle", []);
    const input = create.mock.calls[0][0] as { messages: { content: string }[] };
    expect(input.messages[1].content).not.toContain("Workshop specialities");
    expect(input.messages[1].content).toContain("Oil service");
  });
});
