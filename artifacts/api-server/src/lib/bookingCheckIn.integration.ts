import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, pool, tenantsTable, usersTable, vehiclesTable, clientsTable, bookingsTable, jobsTable, jobStatusHistoryTable, quotationsTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig";
import { checkInBooking, confirmBooking } from "./bookingCheckIn";

if (databaseConnectionConfig().environment !== "development") throw new Error("Development only");
const id = randomUUID();
try {
  await db.insert(tenantsTable).values({ id, slug: `checkin-test-${id}`, name: "Temporary check-in test" });
  const [actor] = await db.insert(usersTable).values({ tenant_id: id, name: "Test advisor", email: `${id}@example.invalid` }).returning();
  const [client] = await db.insert(clientsTable).values({ tenant_id: id, name: "Test customer" }).returning();
  const [vehicle] = await db.insert(vehiclesTable).values({ tenant_id: id, client_id: client.id, plate: "TEST", mileage: "34000" }).returning();
  const [booking] = await db.insert(bookingsTable).values({ tenant_id: id, ref: "BK-test", seq: 1, vehicle_id: vehicle.id, scheduled_at: new Date(), booking_type: "service_job", mileage_in: "344" }).returning();
  assert.equal((await db.select().from(bookingsTable).where(eq(bookingsTable.id, booking.id)))[0].status, "pending");
  assert.equal((await db.select().from(jobsTable).where(eq(jobsTable.tenant_id, id))).length, 0);
  const confirmed = await confirmBooking(id, booking.id, actor);
  assert.equal(confirmed.booking.status, "confirmed");
  assert.equal(confirmed.job.status, "new");
  const [a, b] = await Promise.all([
    checkInBooking(id, booking.id, actor),
    checkInBooking(id, booking.id, actor),
  ]);
  assert.equal(a.job.id, b.job.id);
  assert.equal(a.booking.status, "checked_in");
  assert.equal((await db.select().from(jobsTable).where(eq(jobsTable.tenant_id, id))).length, 1);
  assert.equal(a.job.mileage_in, null);
  assert.equal((await db.select().from(vehiclesTable).where(eq(vehiclesTable.id, vehicle.id)))[0].mileage, "34000");
  const [recovery] = await db.insert(bookingsTable).values({ tenant_id: id, ref: "BK-recovery", seq: 2, vehicle_id: vehicle.id, scheduled_at: new Date(), booking_type: "quick_repair", mileage_in: "100", status: "checked_in" }).returning();
  const recovered = await checkInBooking(id, recovery.id, actor);
  assert.equal(recovered.job.mileage_in, null);
  assert.equal(recovered.job.type, "express_job");
  assert.equal(recovered.job.status, "waiting");
  assert.match(recovered.job.ref, /^EJ-/);
  assert.equal(recovered.job.quotation_id, null);
  assert.equal((await db.select().from(quotationsTable).where(eq(quotationsTable.tenant_id, id))).length, 0);
  assert.equal((await db.select().from(vehiclesTable).where(eq(vehiclesTable.id, vehicle.id)))[0].mileage, "34000");
  const history = await db.select().from(jobStatusHistoryTable).where(eq(jobStatusHistoryTable.job_id, recovered.job.id));
  assert.ok(history.some(h => h.changed_by === actor.id && h.note?.includes("Job created")));
  console.log("PASS: old booking mileage ignored, vehicle unchanged, concurrent retry, checked-in recovery creates four-stage Express Job without quotation");
} finally {
  await db.delete(tenantsTable).where(eq(tenantsTable.id, id));
  await pool.end();
}
