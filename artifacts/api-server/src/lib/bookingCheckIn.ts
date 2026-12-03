import { and, eq, sql } from "drizzle-orm";
import { bookingsTable, bookingActivityTable, jobsTable, jobStatusHistoryTable } from "@workspace/db";
import { retryOnSeqConflict, withTenantSeqLock } from "./seqInsert";
import { MileageError } from "./jobMileage";
import { reserveJobAllowance } from "./jobAllowance";

export function checkInBooking(tenantId: string, bookingId: string, actor: { id: string; name: string }) {
  return transitionBooking(tenantId, bookingId, actor, "checked_in");
}

/** Confirmation creates the linked Job Card or Express card exactly once. */
export function confirmBooking(tenantId: string, bookingId: string, actor: { id: string; name: string }) {
  return transitionBooking(tenantId, bookingId, actor, "confirmed");
}

function transitionBooking(tenantId: string, bookingId: string, actor: { id: string; name: string }, target: "confirmed" | "checked_in") {
  return retryOnSeqConflict(() => withTenantSeqLock(tenantId, async tx => {
    const [booking] = await tx.select().from(bookingsTable)
      .where(and(eq(bookingsTable.id, bookingId), eq(bookingsTable.tenant_id, tenantId))).for("update");
    if (!booking || booking.deleted_at) throw new MileageError("Booking not found.", "booking_not_found", 404);
    if (target === "confirmed" && !["pending", "confirmed"].includes(booking.status))
      throw new MileageError("Only new or confirmed bookings can be confirmed.", "booking_confirmation_conflict", 409);
    if (!["pending", "confirmed", "checked_in"].includes(booking.status))
      throw new MileageError("Only pending, confirmed or already checked-in bookings can be checked in.");
    const type = ["inspection", "quick_repair", "express_job"].includes(booking.booking_type ?? "") ? "express_job" : booking.booking_type || "service_job";
    if (!["service_job", "express_job"].includes(type)) throw new MileageError("Choose a supported booking type first.");
    let [job] = await tx.select().from(jobsTable).where(and(eq(jobsTable.booking_id, bookingId), eq(jobsTable.tenant_id, tenantId)));
    if (target === "checked_in" && type === "service_job" && booking.status === "pending" && !job)
      throw new MileageError("Confirm this booking first to create its Job Card.", "booking_confirmation_required", 409);
    if (!job) {
      await reserveJobAllowance(tx, tenantId);
      const [{ seq }] = await tx.select({ seq: sql<number>`cast(coalesce(max(seq),0)+1 as int)` }).from(jobsTable).where(eq(jobsTable.tenant_id, tenantId));
      [job] = await tx.insert(jobsTable).values({
        tenant_id: tenantId, booking_id: bookingId, seq,
        ref: `${type === "express_job" ? "EJ" : "JC"}-${new Date().getFullYear()}-${String(seq).padStart(4, "0")}`,
        type, status: type === "express_job" ? "waiting" : "new", client_id: booking.client_id, vehicle_id: booking.vehicle_id,
        customer_concern: booking.notes, scheduled_date: booking.scheduled_at.toISOString().slice(0, 10),
      }).returning();
      // Booking readings are historical only. Arrival mileage is captured and
      // validated in the service-job check-in, never copied from a booking.
      await tx.insert(jobStatusHistoryTable).values({ tenant_id: tenantId, job_id: job.id, to_status: job.status, changed_by: actor.id,
        note: target === "confirmed" ? `${type === "express_job" ? "Express card" : "Job Card"} created from booking confirmation` : "Job created from booking check-in" });
    }
    const [updated] = await tx.update(bookingsTable).set({ status: target, updated_at: new Date() }).where(eq(bookingsTable.id, bookingId)).returning();
    if (booking.status !== target) await tx.insert(bookingActivityTable).values({
      tenant_id: tenantId, booking_id: bookingId, type: "status_changed", from_status: booking.status,
      to_status: target, created_by: actor.id, note: target === "confirmed"
        ? (type === "service_job" ? "Booking confirmed and linked Job Card ready under New" : "Booking confirmed and linked Express card ready")
        : "Checked in and linked job ready",
    });
    return { booking: updated, job, previousStatus: booking.status };
  }));
}
