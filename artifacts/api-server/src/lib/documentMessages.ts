import { db, messageLogTable } from "@workspace/db";
import { and, desc, eq } from "drizzle-orm";
import { SendInvoiceDocumentBody } from "@workspace/api-zod";

export function selectedChannels(body: unknown) {
  const parsed = SendInvoiceDocumentBody.safeParse(body);
  if (!parsed.success) return null;
  if (new Set(parsed.data.channels).size !== parsed.data.channels.length) return null;
  return { email: parsed.data.channels.includes("email"), whatsapp: parsed.data.channels.includes("whatsapp") };
}

type ProviderResult = { success: boolean; id?: string; sid?: string; reason?: string };
type Context = { tenantId: string; documentType: "invoice" | "quotation"; documentId: string };

// Write intent before contacting a provider. Never retry an uncertain provider send automatically.
export async function sendDocumentChannel(context: Context, channel: "email" | "whatsapp", recipient: string | null | undefined, send: () => Promise<ProviderResult>) {
  const [entry] = await db.insert(messageLogTable).values({
    tenant_id: context.tenantId, document_type: context.documentType, document_id: context.documentId,
    channel, recipient: recipient || null, status: "pending",
  }).returning();
  let result: ProviderResult;
  try {
    result = recipient ? await send() : { success: false, reason: `Customer has no ${channel === "email" ? "email address" : "WhatsApp or phone number"}` };
  } catch {
    result = { success: false, reason: "Provider request failed; check provider status before retrying" };
  }
  const status = result.success ? "sent" : "failed";
  const error = result.success ? null : result.reason || "Provider did not accept the message";
  const providerId = result.id ?? result.sid ?? null;
  await db.update(messageLogTable).set({ status, provider_id: providerId, error }).where(eq(messageLogTable.id, entry.id));
  return { channel, success: result.success, status, recipient: recipient || null, providerId, error, reason: error, logId: entry.id };
}

export async function documentHistory(context: Context) {
  return db.select().from(messageLogTable).where(and(
    eq(messageLogTable.tenant_id, context.tenantId),
    eq(messageLogTable.document_type, context.documentType),
    eq(messageLogTable.document_id, context.documentId),
  )).orderBy(desc(messageLogTable.created_at), desc(messageLogTable.id));
}
