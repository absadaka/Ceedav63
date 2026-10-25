/**
 * Synthetic development fixtures only. No production queries, phone numbers,
 * Stripe identities, OAuth identities, session tokens, or outbound messages.
 * Reserved .invalid emails cannot deliver to real recipients.
 */
import { randomBytes, scryptSync } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import pg from "pg";
import { developmentConnectionConfig } from "./connectionConfig.js";
import {
  tenantsTable, usersTable, clientsTable, vehiclesTable, bookingsTable,
  jobsTable, invoicesTable, invoiceLineItemsTable, planCatalogTable,
  tenantSettingsTable, catalogItemsTable,
} from "./schema/index.js";

const connection = developmentConnectionConfig();
const pool = new pg.Pool({
  connectionString: connection.connectionString, ssl: connection.ssl,
  max: 1, connectionTimeoutMillis: 10_000,
});
const db = drizzle(pool);
const salt = randomBytes(16).toString("hex");
// Intentionally public fixture credential, accepted only in isolated development.
const passwordHash = `${salt}:${scryptSync("PreviewOnly!2026", salt, 64).toString("hex")}`;

try {
  await db.transaction(async (tx) => {
    await tx.execute("SELECT pg_advisory_xact_lock(742076)");
    const existing = await tx.select({ id: tenantsTable.id }).from(tenantsTable)
      .where(eq(tenantsTable.slug, "demo-workshop")).limit(1);
    if (existing.length) {
      console.log("Synthetic development tenant already exists; no fixtures overwritten.");
      return;
    }
    await tx.insert(planCatalogTable).values({
      plan_key: "development", name: "Development Only", monthly_price: "0", annual_price: "0",
      description: "Fictional preview plan; not a production offer.", is_active: true,
    }).onConflictDoNothing();
    const [tenant] = await tx.insert(tenantsTable).values({
      slug: "demo-workshop", name: "Fictional Preview Workshop", plan: "development",
      status: "active", timezone: "Asia/Dubai", currency: "AED",
      email: "workshop@preview.invalid",
    }).returning();
    await tx.insert(tenantSettingsTable).values({
      tenant_id: tenant.id,
      notifications: {
        booking_confirmation: { email: false, sms: false, whatsapp: false },
        job_status: { email: false, sms: false, whatsapp: false },
        invoice: { email: false, sms: false, whatsapp: false },
        quote: { email: false, sms: false, whatsapp: false },
        reminder: { email: false, sms: false, whatsapp: false },
      },
    });
    const [owner, technician] = await tx.insert(usersTable).values([
      { tenant_id: tenant.id, email: "owner@preview.invalid", name: "Preview Owner", role: "owner" as const, email_verified: true, password_hash: passwordHash },
      { tenant_id: tenant.id, email: "technician@preview.invalid", name: "Preview Technician", role: "technician" as const, email_verified: true, password_hash: passwordHash },
      { email: "admin@preview.invalid", name: "Preview Platform Admin", role: "platform_admin" as const, email_verified: true, password_hash: passwordHash },
    ]).returning();
    const [client] = await tx.insert(clientsTable).values({
      tenant_id: tenant.id, name: "Fictional Test Customer", email: "customer@preview.invalid", created_by: owner.id,
    }).returning();
    const [vehicle] = await tx.insert(vehiclesTable).values({
      tenant_id: tenant.id, client_id: client.id, plate: "TEST-ONLY-001",
      make: "Toyota", model: "Camry", year: "2024",
    }).returning();
    await tx.insert(catalogItemsTable).values({
      tenant_id: tenant.id, sku: "PREVIEW-LABOUR", name: "Fictional Test Service",
      type: "labour", unit_price: "100", created_by: owner.id,
    });
    await tx.insert(bookingsTable).values({
      tenant_id: tenant.id, seq: 1, ref: "BK-TEST-0001",
      client_id: client.id, vehicle_id: vehicle.id, status: "pending",
      scheduled_at: new Date(Date.now() + 86_400_000), created_by: owner.id,
    });
    const [job] = await tx.insert(jobsTable).values({
      tenant_id: tenant.id, seq: 1, ref: "JC-TEST-0001", client_id: client.id,
      vehicle_id: vehicle.id, technician_id: technician.id,
      status: "waiting", customer_concern: "Fictional preview service request", created_by: owner.id,
    }).returning();
    const [invoice] = await tx.insert(invoicesTable).values({
      tenant_id: tenant.id, seq: 1, ref: "INV-TEST-0001",
      job_id: job.id, client_id: client.id, vehicle_id: vehicle.id, status: "draft",
      subtotal: "100", tax_amount: "5", total: "105", created_by: owner.id,
      notes: "Synthetic development fixture. Do not send or collect payment.",
    }).returning();
    await tx.insert(invoiceLineItemsTable).values({
      invoice_id: invoice.id, description: "Fictional Test Service", qty: "1", unit_price: "100", line_total: "100",
    });
    console.log("Synthetic fixtures created: workshop, owner, technician, platform admin, customer, vehicle, booking, job, draft invoice.");
  });
} catch {
  console.error("Development seed failed; fixture transaction rolled back. Check schema and development connection.");
  process.exitCode = 1;
} finally {
  await pool.end();
}
