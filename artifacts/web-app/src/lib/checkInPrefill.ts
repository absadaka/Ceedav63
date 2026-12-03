type BookingPrefill = {
  notes?: string | null;
  mileage_in?: string | number | null;
};

type JobPrefill = {
  customer_concern?: string | null;
  mileage_in?: string | number | null;
};

/** Booking readings are suggestions only; the signed arrival validates them. */
export function checkInPrefill(job: JobPrefill, booking?: BookingPrefill | null) {
  const mileage = booking?.mileage_in;
  return {
    mileage: String(mileage !== null && mileage !== undefined && mileage !== "" ? mileage : job.mileage_in ?? ""),
    concern: booking?.notes?.trim() ? booking.notes : job.customer_concern ?? "",
  };
}
