import { and, eq } from "drizzle-orm";
import { db, clientsTable, vehiclesTable, jobsTable, quotationsTable, bookingsTable, usersTable } from "@workspace/db";

const references = {
  client_id: clientsTable,
  vehicle_id: vehiclesTable,
  job_id: jobsTable,
  quotation_id: quotationsTable,
  booking_id: bookingsTable,
  advisor_id: usersTable,
  technician_id: usersTable,
};

/** Reject unknown or foreign links identically, without revealing their owner. */
export async function invalidTenantReference(
  tenantId: string,
  values: Partial<Record<keyof typeof references, unknown>>,
): Promise<string | null> {
  for (const key of Object.keys(values) as (keyof typeof references)[]) {
    const id = values[key];
    if (id === undefined || id === null || id === "") continue;
    if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return key;
    const table = references[key];
    const [row] = await db.select({ id: table.id }).from(table)
      .where(and(eq(table.id, id), eq(table.tenant_id, tenantId))).limit(1);
    if (!row) return key;
  }
  return null;
}
