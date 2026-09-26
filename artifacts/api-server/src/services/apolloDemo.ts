import { ReplitConnectors } from "@replit/connectors-sdk";
import { db, demoRequestsTable, type DemoRequest } from "@workspace/db";
import { eq } from "drizzle-orm";

type ApolloContact = { id?: string; contact_stage_id?: string };
type ApolloStage = { id: string; name?: string; display_name?: string };
const connectors = new ReplitConnectors();

async function apollo<T>(path: string, method = "GET", data?: object): Promise<T> {
  const response = await connectors.proxy("apollo-oauth", path, {
    method,
    ...(data ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : {}),
  });
  if (!response.ok) {
    // Do not persist Apollo's raw response: it can include lead details.
    throw new Error(`Apollo returned HTTP ${response.status}`);
  }
  return response.json() as Promise<T>;
}

export async function createApolloDemoContact(lead: {
  name: string; email: string; phone: string; workshop: string;
}): Promise<ApolloContact> {
  const [first_name, ...last] = lead.name.trim().split(/\s+/);
  const result = await apollo<ApolloContact & { contact?: ApolloContact }>("/v1/contacts", "POST", {
    first_name,
    last_name: last.join(" ") || undefined,
    email: lead.email,
    organization_name: lead.workshop,
    direct_phone: lead.phone,
    run_dedupe: true,
  });
  const contact = "contact" in result ? result.contact : result;
  if (!contact?.id) throw new Error("Apollo returned no contact ID");
  return contact;
}

export async function listApolloContactStages(): Promise<ApolloStage[]> {
  const result = await apollo<{ contact_stages?: ApolloStage[] }>("/v1/contact_stages");
  if (!Array.isArray(result.contact_stages)) throw new Error("Apollo returned no contact stages");
  return result.contact_stages.map(({ id, name, display_name }) => ({ id, name, display_name }));
}

export async function updateApolloContactStage(contactId: string, stageId: string): Promise<void> {
  await apollo(`/v1/contacts/${encodeURIComponent(contactId)}`, "PATCH", { contact_stage_id: stageId });
}

export async function syncApolloDemoRequest(lead: DemoRequest): Promise<void> {
  // Contact sync is CRM-only; it must never imply an Apollo Meetings reservation.
  if (lead.apollo_contact_id) return;
  try {
    const contact = await createApolloDemoContact(lead);
    await db.update(demoRequestsTable).set({
      apollo_contact_id: contact.id,
      apollo_stage_id: contact.contact_stage_id ?? null,
      apollo_sync_error: null,
      updated_at: new Date(),
    }).where(eq(demoRequestsTable.id, lead.id));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Apollo sync failed";
    await db.update(demoRequestsTable).set({
      apollo_sync_error: message.slice(0, 200),
      updated_at: new Date(),
    }).where(eq(demoRequestsTable.id, lead.id));
  }
}