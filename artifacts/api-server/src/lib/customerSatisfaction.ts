import { z } from "zod";
import { GetCustomerSatisfactionQueryParams, GetCustomerSatisfactionResponse } from "@workspace/api-zod";
import { deliveryFeedbackRecord } from "./deliveryFeedback.js";

// Calendar days are inclusive UTC days, not browser/server-local midnights.
const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Use a valid YYYY-MM-DD date");

export const satisfactionQuery = GetCustomerSatisfactionQueryParams.extend({
  from: calendarDate.optional(),
  to: calendarDate.optional(),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
}).refine(value => !value.from || !value.to || value.from <= value.to, {
  message: "Start date must be on or before end date",
});

export interface ExperienceRow {
  jobId: string;
  jobRef: string;
  jobType: string | null;
  note: string;
  receivedAt: Date;
}

export function summarizeExperience(rows: ExperienceRow[], page: number) {
  // The query supplies only delivery_feedback notes from delivered jobs. Validate
  // JSON independently so an old/malformed note cannot break the whole report.
  const seen = new Set<string>();
  const responses = rows.flatMap(row => {
    if (seen.has(row.jobId) || !["service_job", "express_job"].includes(row.jobType ?? "")) return [];
    try {
      const parsed = deliveryFeedbackRecord.safeParse(JSON.parse(row.note));
      if (!parsed.success) return [];
      seen.add(row.jobId);
      return [{
        jobId: row.jobId, jobRef: row.jobRef, jobType: row.jobType as "service_job" | "express_job",
        rating: parsed.data.rating, feedback: parsed.data.feedback,
        // The database receipt timestamp is authoritative for filtering and display.
        submittedAt: row.receivedAt,
      }];
    } catch { return []; }
  });
  const responseCount = responses.length;
  const pageSize = 25;
  return GetCustomerSatisfactionResponse.parse({
    averageRating: responseCount ? responses.reduce((sum, row) => sum + row.rating, 0) / responseCount : null,
    responseCount, page, pageSize,
    responses: responses.slice((page - 1) * pageSize, page * pageSize),
  });
}
