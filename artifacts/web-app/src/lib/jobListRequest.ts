export class JobListRequestError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "JobListRequestError";
  }
}

export async function requestJobList<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: "no-store" });
  if (!response.ok) {
    throw new JobListRequestError(
      response.status === 401
        ? "Your session has expired or is not valid for this workshop. Sign in again to view job cards."
        : response.status === 403
          ? "Your account does not have permission to view job cards for this workshop."
          : "Job cards could not be loaded. Please try again.",
      response.status,
    );
  }
  return response.json();
}

export function retryJobList(failureCount: number, error: Error) {
  if (error instanceof JobListRequestError && [401, 403].includes(error.status)) return false;
  return failureCount < 1;
}
