import { requestJobList } from "./jobListRequest";

export interface PendingJobBooking {
  id: string;
  ref: string;
  status: string;
  scheduled_at: string;
  created_at: string;
  booking_type: string | null;
  client_name: string | null;
  plate_number: string | null;
  vehicle_make: string | null;
  vehicle_model: string | null;
  notes: string | null;
}

/** Read every page so newer/older pending appointments are not silently lost at the API's page limit. */
export async function loadPendingJobBookings(api: string, tenant: string, signal?: AbortSignal) {
  const rows = new Map<string, PendingJobBooking>();
  for (let page = 1; ; page++) {
    const result = await requestJobList<{ rows: PendingJobBooking[]; total: number }>(
      `${api}/api/bookings?tenant=${encodeURIComponent(tenant)}&awaiting_job_card=true&limit=100&page=${page}`, signal,
    );
    if (!Array.isArray(result.rows) || !Number.isFinite(result.total)) {
      throw new Error("Pending bookings could not be loaded. Please try again.");
    }
    for (const booking of result.rows) rows.set(booking.id, booking);
    if (page * 100 >= result.total) break;
    if (!result.rows.length) throw new Error("Pending bookings changed while loading. Please retry.");
  }
  return [...rows.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
}
