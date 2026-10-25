export class JobDetailLoadError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "JobDetailLoadError";
  }
}

export async function fetchJobDetail<T>(url: string, signal?: AbortSignal): Promise<T> {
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
  if (!data || typeof data !== "object" || !("job" in data)
    || !data.job || typeof data.job !== "object" || !("id" in data.job)) {
    throw new JobDetailLoadError(502, "The server returned incomplete job details. Please try again.");
  }
  return data as T;
}

export function retryJobDetail(failureCount: number, error: Error): boolean {
  return failureCount < 2 && (!(error instanceof JobDetailLoadError) || error.status >= 500);
}
