import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db, pool, tenantsTable, usersTable, bookingsTable, jobsTable } from "@workspace/db";
import { databaseConnectionConfig } from "../../../../lib/db/src/connectionConfig.js";
import router from "../routes/index.js";

assert.equal(databaseConnectionConfig().environment, "development", "Development fixtures only");
process.env.DEVELOPMENT_OUTBOUND_MESSAGING = "";
const tenantId = randomUUID(), foreignId = randomUUID(), slug = `pending-cards-${tenantId}`;
try {
  await db.insert(tenantsTable).values([
    { id: tenantId, slug, name: "Pending bookings test", plan: "professional", status: "active" },
    { id: foreignId, slug: `foreign-${foreignId}`, name: "Other workshop" },
  ]);
  const [owner] = await db.insert(usersTable).values({
    tenant_id: tenantId, role: "owner", name: "Test owner", email: `${randomUUID()}@example.invalid`,
  }).returning();
  const records = [
    { ref: "BK-pending", status: "pending", booking_type: "service_job" },
    { ref: "BK-confirmed", status: "confirmed", booking_type: "service_job" },
    { ref: "BK-legacy", status: "pending", booking_type: null },
    { ref: "BK-express", status: "pending", booking_type: "express_job" },
    { ref: "BK-old-express", status: "pending", booking_type: "quick_repair" },
    { ref: "BK-inspection", status: "confirmed", booking_type: "inspection" },
    { ref: "BK-cancelled", status: "cancelled", booking_type: "service_job" },
    { ref: "BK-arrived", status: "checked_in", booking_type: "service_job" },
    { ref: "BK-no-show", status: "no_show", booking_type: "service_job" },
    { ref: "BK-deleted", status: "pending", booking_type: "service_job", deleted_at: new Date() },
    { ref: "BK-linked", status: "pending", booking_type: "service_job" },
  ];
  const bookings = await db.insert(bookingsTable).values(records.map((row, index) => ({
    ...row, tenant_id: tenantId, seq: index + 1, status: row.status as any, scheduled_at: new Date("2026-01-01T09:00:00Z"),
  }))).returning();
  await db.insert(bookingsTable).values({ tenant_id: foreignId, seq: 1, ref: "BK-private", status: "pending",
    booking_type: "service_job", scheduled_at: new Date() });
  await db.insert(jobsTable).values({ tenant_id: tenantId, seq: 1, ref: "JC-linked", type: "service_job",
    status: "delivered", booking_id: bookings.find(b => b.ref === "BK-linked")!.id });
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => {
    req.user = { id: owner.id, role: "owner", name: owner.name, tenantId };
    req.tenant = { id: tenantId, slug }; next();
  });
  app.use(router);
  const pending = () => request(app).get(`/bookings?tenant=${slug}&awaiting_job_card=true&limit=2`);
  const first = (await pending().expect(200)).body;
  assert.equal(first.total, 3);
  const second = (await request(app).get(`/bookings?tenant=${slug}&awaiting_job_card=true&limit=2&page=2`).expect(200)).body;
  assert.deepEqual([...first.rows, ...second.rows].map(row => row.ref).sort(), ["BK-confirmed", "BK-legacy", "BK-pending"]);
  assert.equal((await db.select().from(jobsTable).where(eq(jobsTable.tenant_id, tenantId))).length, 1, "Listing bookings creates no job");
  const normal = (await request(app).get(`/bookings?tenant=${slug}`).expect(200)).body;
  assert.equal(normal.total, records.length, "Normal booking list contract unchanged");

  // Check in once, even if two requests race. It disappears from New bookings and becomes a real New Job Card.
  const booking = bookings.find(b => b.ref === "BK-pending")!;
  const checkIn = () => request(app).post(`/bookings/${booking.id}/status?tenant=${slug}`).send({ status: "checked_in" }).expect(200);
  const [a, b] = await Promise.all([checkIn(), checkIn()]);
  assert.equal(a.body.job.id, b.body.job.id);
  assert.equal(a.body.job.status, "new");
  assert.equal(a.body.job.booking_id, booking.id);
  assert.equal((await pending().expect(200)).body.total, 2);
  assert.equal((await db.select().from(jobsTable).where(eq(jobsTable.booking_id, booking.id))).length, 1);
  console.log("PASS pending Job Card bookings: type/status/deletion/tenant filters, linked-job exclusion, pagination, no early job creation, concurrent check-in");
} finally {
  await db.delete(tenantsTable).where(eq(tenantsTable.id, tenantId));
  await db.delete(tenantsTable).where(eq(tenantsTable.id, foreignId));
  await pool.end();
}
