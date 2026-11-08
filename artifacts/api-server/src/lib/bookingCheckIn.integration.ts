import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, pool, tenantsTable, usersTable, vehiclesTable, clientsTable, bookingsTable, jobsTable, jobStatusHistoryTable, quotationsTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig";
import { checkInBooking } from "./bookingCheckIn";

if (databaseConnectionConfig().environment !== "development") throw new Error("Development only");
const id = randomUUID();
try {
  await db.insert(tenantsTable).values({ id, slug: `checkin-test-${id}`, name: "Temporary check-in test" });
  const [actor] = await db.insert(usersTable).values({ tenant_id: id, name: "Test advisor", email: `${id}@example.invalid` }).returning();
  const [client] = await db.insert(clientsTable).values({ tenant_id: id, name: "Test customer" }).returning();
  const [vehicle] = await db.insert(vehiclesTable).values({ tenant_id: id, client_id: client.id, plate: "TEST", mileage: "34000" }).returning();
  const [booking] = await db.insert(bookingsTable).values({ tenant_id: id, ref: "BK-test", seq: 1, vehicle_id: vehicle.id, scheduled_at: new Date(), booking_type: "service_job", mileage_in: "344" }).returning();
  await assert.rejects(checkInBooking(id, booking.id, actor, {}), /below the recorded/);
  assert.equal((await db.select().from(bookingsTable).where(eq(bookingsTable.id, booking.id)))[0].status, "pending");
  assert.equal((await db.select().from(jobsTable).where(eq(jobsTable.tenant_id, id))).length, 0);
  const [a, b] = await Promise.all([
    checkInBooking(id, booking.id, actor, { mileage_in: "35000" }),
    checkInBooking(id, booking.id, actor, { mileage_in: "35000" }),
  ]);
  assert.equal(a.job.id, b.job.id);
  assert.equal(a.booking.status, "checked_in");
  assert.equal((await db.select().from(jobsTable).where(eq(jobsTable.tenant_id, id))).length, 1);
  assert.equal((await db.select().from(vehiclesTable).where(eq(vehiclesTable.id, vehicle.id)))[0].mileage, "35000");
  const [recovery] = await db.insert(bookingsTable).values({ tenant_id: id, ref: "BK-recovery", seq: 2, vehicle_id: vehicle.id, scheduled_at: new Date(), booking_type: "quick_repair", mileage_in: "100", status: "checked_in" }).returning();
  await assert.rejects(checkInBooking(id, recovery.id, actor, { mileage_override: true, mileage_override_reason: "Correction" }), /Reload and review/);
  const recovered = await checkInBooking(id, recovery.id, actor, {
    mileage_override: true, mileage_override_reason: "Replacement odometer recorded by customer",
    expected_mileage_in: null, expected_vehicle_mileage: "35000",
  });
  assert.equal(recovered.job.mileage_in, "100");
  assert.ok(recovered.job.quotation_id);
  assert.equal((await db.select().from(quotationsTable).where(eq(quotationsTable.tenant_id, id))).length, 1);
  assert.equal((await db.select().from(vehiclesTable).where(eq(vehiclesTable.id, vehicle.id)))[0].mileage, "35000");
  const history = await db.select().from(jobStatusHistoryTable).where(eq(jobStatusHistoryTable.job_id, recovered.job.id));
  assert.ok(history.some(h => h.changed_by === actor.id && h.note?.includes("Replacement odometer")));
  console.log("PASS: atomic rollback, corrected mileage, concurrent retry, checked-in recovery, quick-repair quotation, reasoned override and audit");
} finally {
  await db.delete(tenantsTable).where(eq(tenantsTable.id, id));
  await pool.end();
}
