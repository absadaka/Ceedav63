export async function checkInBooking(url: string) {
  const response = await fetch(url, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "checked_in" }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Check-in failed. Nothing was changed.");
  return result;
}

/** A Job Card created (or recovered) from a booking still needs its signed vehicle intake. */
export function needsVehicleIntake(job?: { type?: string | null; status?: string | null } | null) {
  return job?.type === "service_job" && job.status === "new";
}
