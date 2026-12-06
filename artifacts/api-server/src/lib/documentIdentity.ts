import { db, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";

/** Never use a staff login as a customer-facing workshop contact. */
export function documentIdentity(
  email: string | null | undefined,
  members: { id: string; name: string | null; email: string }[],
  staffId?: string | null,
) {
  const normalized = email?.trim().toLowerCase();
  const member = members.find(person => person.id === staffId);
  // Legacy records can contain a login address in the name field.
  const name = member?.name?.replace(/\S+@\S+/g, "").trim() || null;
  return {
    email: normalized && !members.some(person => person.email.trim().toLowerCase() === normalized)
      ? email!.trim() : null,
    preparedByName: name,
  };
}

export async function getDocumentIdentity(
  tenant: { id: string; email?: string | null }, staffId?: string | null,
) {
  const members = await db.select({ id: usersTable.id, name: usersTable.name, email: usersTable.email })
    .from(usersTable).where(eq(usersTable.tenant_id, tenant.id));
  return documentIdentity(tenant.email, members, staffId);
}
