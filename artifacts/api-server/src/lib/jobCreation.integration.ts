import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { db, pool, tenantsTable, usersTable, clientsTable, vehiclesTable, bookingsTable,
  jobsTable, sessionsTable, bookingActivityTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import { tenantMiddleware } from "../middleware/requireTenant.js";
import router from "../routes/index.js";

assert.equal(databaseConnectionConfig().environment, "development", "Synthetic fixtures must never run in production.");
const tenantId = randomUUID(), slug = `job-creation-${tenantId}`;
try {
  await db.insert(tenantsTable).values({ id: tenantId, slug, name: "Synthetic creation fixture", plan: "professional", status: "active" });
  const [owner] = await db.insert(usersTable).values({
    tenant_id: tenantId, role: "owner", name: "Fixture owner", email: `${randomUUID()}@example.invalid`, is_active: true,
  }).returning();
  const token = randomUUID();
  await db.insert(sessionsTable).values({
    user_id: owner.id, token_hash: createHash("sha256").update(token).digest("hex"),
    expires_at: new Date(Date.now() + 3600000),
  });
  const [customer] = await db.insert(clientsTable).values({ tenant_id: tenantId, name: "Synthetic customer" }).returning();
  const [vehicle] = await db.insert(vehiclesTable).values({
    tenant_id: tenantId, client_id: customer.id, make: "Toyota", model: "Camry", plate: "FIXTURE-JC",
  }).returning();
  const app = express(); app.use(express.json()); app.use(tenantMiddleware); app.use(router);
  const create = (body: Record<string, unknown>) => request(app).post(`/jobs?tenant=${slug}`).set("x-session-token", token).send(body);
  const payload = { type: "service_job", client_id: customer.id, vehicle_id: vehicle.id, customer_concern: "Synthetic concern" };
  const response = await create(payload).expect(201);
  const job = response.body.job;
  assert.equal(job.status, "new");
  assert.ok(job.booking_id);
  const [booking] = await db.select().from(bookingsTable).where(and(eq(bookingsTable.id, job.booking_id), eq(bookingsTable.tenant_id, tenantId)));
  assert.equal(booking.status, "confirmed");
  assert.equal(booking.booking_type, "service_job");
  assert.equal(booking.client_id, customer.id);
  assert.equal(booking.vehicle_id, vehicle.id);
  assert.equal(booking.notes, payload.customer_concern);
  const activity = await db.select().from(bookingActivityTable).where(eq(bookingActivityTable.booking_id, booking.id));
  assert.equal(activity.length, 1);
  const listed = await request(app).get(`/bookings?tenant=${slug}`).set("x-session-token", token).expect(200);
  assert.ok(listed.body.rows.some((b: any) => b.id === booking.id), "Auto booking is visible through Bookings API");
  const bookingCount = async () => (await db.select().from(bookingsTable).where(eq(bookingsTable.tenant_id, tenantId))).length;
  const before = await bookingCount();
  await create({ ...payload, mileage_in: "invalid" }).expect(400);
  assert.equal(await bookingCount(), before, "Failed Job Card creation leaves no orphan booking");
  assert.equal((await db.select().from(jobsTable).where(eq(jobsTable.tenant_id, tenantId))).length, 1);
  await create({ ...payload, type: "express_job" }).expect(201);
  assert.equal(await bookingCount(), before, "Express creation is unchanged");
  const parallel = await Promise.all([create(payload), create(payload)]);
  assert.ok(parallel.every(r => r.status === 201), "Concurrent creates succeed with distinct references");
  assert.equal(new Set(parallel.map(r => r.body.job.booking_id)).size, 2);
  assert.equal(await bookingCount(), before + 2);
  console.log("PASS: linked confirmed booking, visibility, atomic rollback, concurrent creation, Express unchanged");
} finally {
  await db.delete(tenantsTable).where(eq(tenantsTable.id, tenantId));
  await pool.end();
}
