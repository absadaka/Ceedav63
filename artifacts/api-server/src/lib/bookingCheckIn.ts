import { and, eq, sql } from "drizzle-orm";
import { bookingsTable, bookingActivityTable, jobsTable, quotationsTable, jobStatusHistoryTable, vehiclesTable } from "@workspace/db";
import { retryOnSeqConflict, withTenantSeqLock } from "./seqInsert";
import { applyJobMileage, MileageError, type MileageInput } from "./jobMileage";

export function checkInBooking(tenantId: string, bookingId: string, actor: { id: string; name: string }, input: MileageInput) {
  if (input.mileage_in !== undefined && (input.mileage_in === null || String(input.mileage_in).trim() === ""))
    throw new MileageError("Enter a mileage reading; the booking reading cannot be cleared during check-in.");
  return retryOnSeqConflict(() => withTenantSeqLock(tenantId, async tx => {
    const [booking] = await tx.select().from(bookingsTable)
      .where(and(eq(bookingsTable.id, bookingId), eq(bookingsTable.tenant_id, tenantId))).for("update");
    if (!booking || booking.deleted_at) throw new MileageError("Booking not found.", "booking_not_found", 404);
    if (!["pending", "confirmed", "checked_in"].includes(booking.status))
      throw new MileageError("Only pending, confirmed or already checked-in bookings can be checked in.");
    let [job] = await tx.select().from(jobsTable).where(and(eq(jobsTable.booking_id, bookingId), eq(jobsTable.tenant_id, tenantId)));
    if (!job) {
      const type = booking.booking_type === "inspection" ? "quick_repair" : booking.booking_type || "service_job";
      if (!["service_job", "quick_repair"].includes(type)) throw new MileageError("Choose a supported booking type first.");
      const [{ seq }] = await tx.select({ seq: sql<number>`cast(coalesce(max(seq),0)+1 as int)` }).from(jobsTable).where(eq(jobsTable.tenant_id, tenantId));
      [job] = await tx.insert(jobsTable).values({
        tenant_id: tenantId, booking_id: bookingId, seq,
        ref: `${type === "quick_repair" ? "QR" : "JC"}-${new Date().getFullYear()}-${String(seq).padStart(4, "0")}`,
        type, status: "new", client_id: booking.client_id, vehicle_id: booking.vehicle_id,
        customer_concern: booking.notes, scheduled_date: booking.scheduled_at.toISOString().slice(0, 10),
      }).returning();
      const mileage = input.mileage_in ?? booking.mileage_in;
      if (mileage !== null && mileage !== undefined && mileage !== "") {
        const reading = await applyJobMileage(tx, job, tenantId, actor, { ...input, mileage_in: mileage }).catch(async error => {
          if (error instanceof MileageError && error.code === "mileage_override_required") {
            const [vehicle] = job.vehicle_id ? await tx.select({ mileage: vehiclesTable.mileage }).from(vehiclesTable)
              .where(and(eq(vehiclesTable.id, job.vehicle_id), eq(vehiclesTable.tenant_id, tenantId))) : [];
            Object.assign(error, { expected_vehicle_mileage: vehicle?.mileage ?? null, expected_mileage_in: null });
          }
          throw error;
        });
        await tx.update(jobsTable).set(reading.patch).where(eq(jobsTable.id, job.id));
        Object.assign(job, reading.patch);
        await tx.update(bookingsTable).set({ mileage_in: job.mileage_in }).where(eq(bookingsTable.id, bookingId));
      }
      if (type === "quick_repair") {
        const [{ seq: qseq }] = await tx.select({ seq: sql<number>`cast(coalesce(max(seq),0)+1 as int)` }).from(quotationsTable).where(eq(quotationsTable.tenant_id, tenantId));
        const [quote] = await tx.insert(quotationsTable).values({
          tenant_id: tenantId, seq: qseq, ref: `QT-${new Date().getFullYear()}-${String(qseq).padStart(4, "0")}`,
          client_id: booking.client_id, vehicle_id: booking.vehicle_id, tax_rate: "5.00", status: "draft",
        }).returning();
        await tx.update(jobsTable).set({ quotation_id: quote.id }).where(eq(jobsTable.id, job.id));
        job.quotation_id = quote.id;
      }
      await tx.insert(jobStatusHistoryTable).values({ tenant_id: tenantId, job_id: job.id, to_status: "new", changed_by: actor.id, note: "Job created from booking check-in" });
    }
    const [updated] = await tx.update(bookingsTable).set({ status: "checked_in", updated_at: new Date() }).where(eq(bookingsTable.id, bookingId)).returning();
    if (booking.status !== "checked_in") await tx.insert(bookingActivityTable).values({
      tenant_id: tenantId, booking_id: bookingId, type: "status_changed", from_status: booking.status,
      to_status: "checked_in", created_by: actor.id, note: "Checked in and linked job created",
    });
    return { booking: updated, job };
  }));
}
