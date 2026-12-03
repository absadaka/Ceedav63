import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db, pool, tenantsTable, usersTable, clientsTable, vehiclesTable, bookingsTable, jobsTable, bookingActivityTable, jobStatusHistoryTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import { CHECK_IN_TERMS_VERSION } from "./jobCheckIn.js";
import router from "../routes/index.js";

assert.equal(databaseConnectionConfig().environment, "development", "Development fixtures only");
process.env.DEVELOPMENT_OUTBOUND_MESSAGING = "";
const tenantId = randomUUID(), foreignId = randomUUID(), slug = `confirm-booking-${tenantId}`;
try {
  await db.insert(tenantsTable).values([
    { id: tenantId, slug, name: "Confirmation fixture", plan: "professional", status: "active" },
    { id: foreignId, slug: `foreign-${foreignId}`, name: "Other workshop" },
  ]);
  const [owner] = await db.insert(usersTable).values({ tenant_id: tenantId, role: "owner", name: "Test owner", email: `${randomUUID()}@example.invalid` }).returning();
  const [customer] = await db.insert(clientsTable).values({ tenant_id: tenantId, name: "Fixture customer" }).returning();
  const [vehicle] = await db.insert(vehiclesTable).values({
    tenant_id: tenantId, client_id: customer.id, plate: "CONFIRM-TEST", vin: "FIXTURE-VIN", mileage: "34000",
  }).returning();
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => {
    req.user = { id: owner.id, role: "owner", name: owner.name, tenantId };
    req.tenant = { id: tenantId, slug };
    req.log = { error: () => {}, warn: () => {}, info: () => {} }; next();
  });
  app.use(router);
  const call = (method: "get" | "post", path: string) => request(app)[method](`${path}${path.includes("?") ? "&" : "?"}tenant=${slug}`);
  const create = (type = "service_job") => call("post", "/bookings").send({
    booking_type: type, scheduled_at: "2026-12-10T09:00:00Z", client_id: customer.id, vehicle_id: vehicle.id,
    notes: "Inspect brakes", mileage_in: "100",
  }).expect(201);

  const created = await create(), booking = created.body.booking;
  assert.equal(booking.status, "pending");
  assert.equal((await call("get", "/bookings").expect(200)).body.rows[0].ref, booking.ref);
  assert.equal((await call("get", "/jobs/kanban").expect(200)).body.new.length, 0, "A new booking is not a Job Card");
  await call("post", `/bookings/${booking.id}/status`).send({ status: "checked_in" }).expect(409);
  const confirm = (id: string) => call("post", `/bookings/${id}/status`).send({ status: "confirmed" });
  const [a, b] = await Promise.all([confirm(booking.id).expect(200), confirm(booking.id).expect(200)]);
  assert.equal(a.body.job.id, b.body.job.id, "Concurrent confirmation creates only one Job Card");
  const job = a.body.job;
  assert.equal(job.status, "new"); assert.equal(job.type, "service_job");
  assert.equal(a.body.booking.status, "confirmed");
  assert.equal(job.booking_id, booking.id); assert.equal(job.client_id, customer.id); assert.equal(job.vehicle_id, vehicle.id);
  assert.equal(job.customer_concern, "Inspect brakes"); assert.equal(job.mileage_in, null);
  assert.equal((await db.select().from(vehiclesTable).where(eq(vehiclesTable.id, vehicle.id)))[0].mileage, "34000");
  assert.equal((await call("get", "/jobs/kanban").expect(200)).body.new.filter((row: any) => row.id === job.id).length, 1);
  assert.equal((await call("get", "/jobs").expect(200)).body.data.filter((row: any) => row.id === job.id).length, 1);
  assert.equal((await confirm(booking.id).expect(200)).body.job.id, job.id, "Retry reuses linked card");
  const history = await db.select().from(bookingActivityTable).where(eq(bookingActivityTable.booking_id, booking.id));
  assert.equal(history.filter(row => row.to_status === "confirmed").length, 1);
  const jobHistory = await db.select().from(jobStatusHistoryTable).where(eq(jobStatusHistoryTable.job_id, job.id));
  assert.ok(jobHistory.some(row => row.changed_by === owner.id && row.note?.includes("confirmation")));

  // Arrival is a separate step on the New Job Card, not part of confirmation.
  await call("post", `/jobs/${job.id}/check-in`).send({
    mileage: 34500, levelPercent: 50, checkedInAt: new Date().toISOString(),
    concern: "Inspect brakes", services: ["Brake Check"], notes: "",
    advisorId: owner.id, valuablesAccepted: true, termsAccepted: true, termsVersion: CHECK_IN_TERMS_VERSION,
    signature: { mode: "typed", name: "Fixture customer" }, photos: [], damage: [],
  }).expect(201);
  assert.equal((await db.select().from(jobsTable).where(eq(jobsTable.id, job.id)))[0].status, "waiting");
  assert.equal((await db.select().from(bookingsTable).where(eq(bookingsTable.id, booking.id)))[0].status, "checked_in");
  await confirm(booking.id).expect(409);

  // Preserve existing confirmed/legacy bookings and progressed cards when confirmation is retried.
  const legacy = (await create()).body.booking;
  await db.update(bookingsTable).set({ status: "confirmed", booking_type: null }).where(eq(bookingsTable.id, legacy.id));
  const repaired = await confirm(legacy.id).expect(200);
  assert.equal(repaired.body.job.status, "new");
  await db.update(jobsTable).set({ status: "in_progress" }).where(eq(jobsTable.id, repaired.body.job.id));
  assert.equal((await confirm(legacy.id).expect(200)).body.job.status, "in_progress", "Never reset an existing job");

  const expressBooking = (await create("express_job")).body.booking;
  const [expressConfirmed, expressRetry] = await Promise.all([
    confirm(expressBooking.id).expect(200), confirm(expressBooking.id).expect(200),
  ]);
  const expressJob = expressConfirmed.body.job;
  assert.equal(expressJob.type, "express_job");
  assert.equal(expressJob.status, "waiting", "Express keeps its existing starting stage");
  assert.equal(expressConfirmed.body.booking.status, "confirmed", "Confirmation does not check in the booking");
  assert.equal(expressJob.booking_id, expressBooking.id);
  assert.equal(expressRetry.body.job.id, expressJob.id, "Concurrent Express confirmation reuses one card");
  assert.equal((await call("get", "/jobs?type=express_job").expect(200)).body.data.filter((row: any) => row.id === expressJob.id).length, 1);
  assert.equal((await call("post", `/bookings/${expressBooking.id}/status`).send({ status: "checked_in" }).expect(200)).body.job.id, expressJob.id, "Check-in reuses the confirmed Express card");
  const cancelled = (await create()).body.booking;
  await db.update(bookingsTable).set({ status: "cancelled" }).where(eq(bookingsTable.id, cancelled.id));
  await confirm(cancelled.id).expect(409);
  const deleted = (await create()).body.booking;
  await db.update(bookingsTable).set({ deleted_at: new Date() }).where(eq(bookingsTable.id, deleted.id));
  await confirm(deleted.id).expect(404);
  const [foreignBooking] = await db.insert(bookingsTable).values({ tenant_id: foreignId, seq: 1, ref: "BK-private", booking_type: "service_job", scheduled_at: new Date() }).returning();
  await confirm(foreignBooking.id).expect(404);

  // The job allowance is charged when the actual job is created at confirmation; failure is atomic.
  const existing = await db.select().from(jobsTable).where(eq(jobsTable.tenant_id, tenantId));
  await db.insert(jobsTable).values(Array.from({ length: 30 - existing.length }, (_, index) => ({
    tenant_id: tenantId, seq: index + 100, ref: `JC-allowance-${index}`, status: "new" as const, type: "service_job" as const,
  })));
  await db.update(tenantsTable).set({ plan: "starter" }).where(eq(tenantsTable.id, tenantId));
  const limited = (await create()).body.booking;
  await confirm(limited.id).expect(402);
  assert.equal((await db.select().from(bookingsTable).where(eq(bookingsTable.id, limited.id)))[0].status, "pending");
  assert.equal((await db.select().from(jobsTable).where(eq(jobsTable.booking_id, limited.id))).length, 0);
  const limitedExpress = (await create("express_job")).body.booking;
  await confirm(limitedExpress.id).expect(402);
  assert.equal((await db.select().from(bookingsTable).where(eq(bookingsTable.id, limitedExpress.id)))[0].status, "pending");
  assert.equal((await db.select().from(jobsTable).where(eq(jobsTable.booking_id, limitedExpress.id))).length, 0);
  console.log("PASS booking-only creation → atomic confirmed/New Job Card → separate vehicle intake; retries, old data, tenant isolation, Express preservation and allowance rollback");
} finally {
  await db.delete(tenantsTable).where(eq(tenantsTable.id, tenantId));
  await db.delete(tenantsTable).where(eq(tenantsTable.id, foreignId));
  await pool.end();
}
