import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { satisfactionQuery, summarizeExperience, type ExperienceRow } from "./customerSatisfaction.js";

const row = (rating: number, overrides: Partial<ExperienceRow> = {}): ExperienceRow => ({
  jobId: randomUUID(), jobRef: "JC-1", jobType: "service_job",
  note: JSON.stringify({ rating, feedback: "After delivery", submittedAt: "2026-12-05T12:00:00.000Z", handoverAt: "2026-12-04T12:00:00.000Z" }),
  receivedAt: new Date("2026-12-05T12:00:00.000Z"), ...overrides,
});

describe("customer satisfaction", () => {
  it("validates real calendar dates, chronological ranges and integer pages", () => {
    for (const query of [
      { from: "2026-02-29" }, { from: "2026-13-01" }, { from: "2026-2-01" },
      { from: "2026-12-06", to: "2026-12-05" }, { page: "0" }, { page: "1.5" }, { page: ["1", "2"] },
    ]) expect(satisfactionQuery.safeParse(query).success).toBe(false);
    expect(satisfactionQuery.parse({ from: "2024-02-29", to: "2024-02-29", page: "2" }).page).toBe(2);
    expect(satisfactionQuery.parse({}).page).toBe(1);
  });
  it("keeps empty feedback unrated rather than presenting a zero-star average", () => {
    expect(summarizeExperience([], 1)).toMatchObject({ averageRating: null, responseCount: 0, responses: [] });
  });
  it("counts ratings without comments and includes both job types", () => {
    const data = summarizeExperience([row(1), row(5, { jobType: "express_job", note: row(5).note.replace("After delivery", "") })], 1);
    expect(data.averageRating).toBe(3);
    expect(data.responseCount).toBe(2);
    expect(data.responses[1].feedback).toBe("");
  });
  it("ignores corrupt notes, incomplete handover-shaped records and invalid ratings", () => {
    const data = summarizeExperience([
      row(5, { note: "not json" }), row(4, { note: '{"rating":5,"recordedAt":"2026-12-05T12:00:00Z"}' }),
      row(6), row(0), row(1.5), row(4, { jobType: "inspection" }), row(2),
    ], 1);
    expect(data.responseCount).toBe(1);
    expect(data.averageRating).toBe(2);
  });
  it("does not double-count a job, and computes totals before pagination", () => {
    const first = row(5);
    const rows = [first, row(1, { jobId: first.jobId }), ...Array.from({ length: 25 }, () => row(1))];
    const data = summarizeExperience(rows, 2);
    expect(data.responseCount).toBe(26);
    expect(data.averageRating).toBe(30 / 26);
    expect(data.responses).toHaveLength(1);
    expect(summarizeExperience(rows, 3).responses).toHaveLength(0);
  });
});
