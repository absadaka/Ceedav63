import type { DetailData } from "./jobDetailTypes";
import { jobDetailResponseSchema } from "./jobDetailSchema";

export class JobDetailLoadError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "JobDetailLoadError";
  }
}

export async function fetchJobDetail(url: string, signal?: AbortSignal): Promise<DetailData> {
  const response = await fetch(url, { signal, cache: "no-store" });
  if (!response.ok) {
    const message = response.status === 404 ? "This job could not be found."
      : response.status === 401 ? "Your session has expired. Sign in again to open this job."
      : response.status === 403 ? "You do not have permission to open this job."
      : "The server could not load this job. Please try again.";
    throw new JobDetailLoadError(response.status, message);
  }
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new JobDetailLoadError(502, "The server returned an incomplete response. Please try again.");
  }
  if (!jobDetailResponseSchema.safeParse(data).success) {
    throw new JobDetailLoadError(502, "The server returned incomplete job details. Please try again.");
  }
  // The focused schema checks fields consumed by the page; preserve additional
  // API fields and legacy check-in records exactly as received.
  return data as DetailData;
}

export function retryJobDetail(failureCount: number, error: Error): boolean {
  return failureCount < 2 && (!(error instanceof JobDetailLoadError) || error.status >= 500);
}
