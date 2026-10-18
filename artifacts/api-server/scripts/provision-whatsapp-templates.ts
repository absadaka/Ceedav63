/**
 * Explicit administrative operation; never runs in an application worker.
 * --create: create missing CEEDA drafts on the configured sender's WABA.
 * --validate: validate drafts without submitting anything to Meta.
 * --submit: validate, then submit matching drafts for Meta review.
 * --update-draft: explicitly replace draft language content using revision checks.
 * No flags: read-only status report. Never sends WhatsApp messages.
 */
import { createHash } from "node:crypto";
import { WHATSAPP_TEMPLATE_BODIES, whatsappTemplateSlug, whatsappTemplateParameterNames, type WhatsAppCustomerEvent } from "../src/services/customerWhatsAppTemplates.js";

const flags = new Set(process.argv.slice(2));
const key = process.env.BIRD_ACCESS_KEY?.trim();
const base = key?.startsWith("bk_eu1_") ? "https://eu1.platform.bird.com/v1"
  : key?.startsWith("bk_us1_") ? "https://us1.platform.bird.com/v1" : undefined;
if (!base || !key) throw new Error("A configured regional Bird access key is required");

async function api(path: string, body?: unknown, operation?: string): Promise<any> {
  const headers: Record<string, string> = { Authorization: `Bearer ${key}`, Accept: "application/json" };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    headers["Idempotency-Key"] = createHash("sha256").update(`ceeda-templates:${operation}:${JSON.stringify(body)}`).digest("hex");
  }
  const response = await fetch(`${base}${path}`, {
    method: body === undefined ? "GET" : operation?.startsWith("write:") ? "PUT" : "POST", headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30_000),
  });
  const result = await response.json() as Record<string, any>;
  if (!response.ok) {
    // Do not print provider payloads, credentials, or phone numbers.
    const error = result.error || result;
    throw new Error(`Bird ${response.status}: ${error.code || "request_failed"}: ${error.message || "See the Bird dashboard"}`);
  }
  return result;
}
async function all(path: string): Promise<any[]> {
  const rows: any[] = [];
  let cursor: string | undefined;
  do {
    const result = await api(`${path}?limit=100${cursor ? `&starting_after=${encodeURIComponent(cursor)}` : ""}`);
    rows.push(...(result.data || []));
    cursor = result.next_cursor || undefined;
  } while (cursor);
  return rows;
}
const examples: Record<WhatsAppCustomerEvent, string[]> = {
  booking_received: ["Alex", "Example Workshop", "BK-1001", "24 October 2026 at 10:00 AM GST", "Toyota Corolla ABC 1234"],
  booking_confirmation: ["Alex", "Example Workshop", "BK-1001", "24 October 2026 at 10:00 AM GST", "Toyota Corolla ABC 1234"],
  booking_rescheduled: ["Alex", "Example Workshop", "BK-1001", "24 October 2026 at 10:00 AM GST", "25 October 2026 at 11:00 AM GST", "Toyota Corolla ABC 1234"],
  booking_cancelled: ["Alex", "Example Workshop", "BK-1001", "24 October 2026 at 10:00 AM GST", "Cancelled at the customer's request"],
  reminder: ["Alex", "Example Workshop", "BK-1001", "24 October 2026 at 10:00 AM GST", "Toyota Corolla ABC 1234"],
  vehicle_ready: ["Alex", "Example Workshop", "JB-1001", "Toyota Corolla ABC 1234"],
  quote: ["Alex", "Example Workshop", "QT-1001", "500.00 AED", "https://example.com/?action=approve", "https://example.com/?action=reject"],
  invoice: ["Alex", "Example Workshop", "INV-1001", "500.00 AED", "400.00 AED", "31 October 2026", "https://example.com/?action=pay"],
};

async function main() {
  const normalize = (value: unknown) => String(value || "").replace(/\D/g, "");
  const sender = (await all("/whatsapp/numbers")).find((n) => normalize(n.phone_number) === normalize(process.env.BIRD_WHATSAPP_SENDER));
  if (!sender || sender.scope !== "workspace" || sender.status !== "connected" || !sender.waba) {
    throw new Error("The configured sender must be a connected, workspace-owned WhatsApp number with a WABA");
  }
  const catalog = await all("/whatsapp/templates");
  const selected = process.env.CEEDA_TEMPLATE_ONLY;
  for (const event of Object.keys(WHATSAPP_TEMPLATE_BODIES) as WhatsAppCustomerEvent[]) {
    const slug = whatsappTemplateSlug(event);
    if (selected && selected !== slug) continue;
    const components = [{
      type: "body", text: WHATSAPP_TEMPLATE_BODIES[event],
      example_parameters: examples[event].map((text, index) => ({ type: "text", text, name: whatsappTemplateParameterNames(event)[index] })),
    }];
    let template = catalog.find((t) => t.slug === slug);
    if (!template && flags.has("--create")) {
      template = await api("/whatsapp/templates", {
        slug, name: slug, category: "utility", default_language: "en",
        waba: sender.waba, on_missing_language: "fail", languages: { en: { components } },
      }, `create:${sender.waba}:${slug}`);
      console.log(JSON.stringify({ slug, operation: "created", status: template.status, hasDraft: !!template.draft_version_id }));
    }
    if (!template) { console.log(JSON.stringify({ slug, status: "not_created" })); continue; }
    if (String(template.waba) !== String(sender.waba)) throw new Error(`${slug}: existing template belongs to a different WhatsApp account; not modified`);
    if (template.available_languages?.includes("en")) {
      console.log(JSON.stringify({ slug, status: "approved", availableLanguages: template.available_languages }));
      continue;
    }
    const version = template.draft_version_id;
    if (!version || (!flags.has("--validate") && !flags.has("--submit"))) {
      console.log(JSON.stringify({ slug, status: template.status, languages: template.languages, hasDraft: !!version, awaitingReview: !!template.pending_version_id }));
      continue;
    }
    const languagePath = `/whatsapp/templates/${slug}/versions/${version}/languages/en`;
    let language = await api(languagePath);
    if (flags.has("--update-draft")) {
      // Compare-and-set protects changes another editor made after this read.
      await api(languagePath, { components, revision: language.revision }, `write:${slug}:${version}`);
      language = await api(languagePath);
    }
    const body = language.components?.find((c: any) => c.type === "body");
    if (body?.text !== WHATSAPP_TEMPLATE_BODIES[event] || language.components.length !== 1) {
      throw new Error(`${slug}: draft differs from the application; not submitted`);
    }
    const path = `/whatsapp/templates/${slug}/versions/${version}/submit`;
    const contentHash = createHash("sha256").update(JSON.stringify(language.components)).digest("hex");
    const validation = await api(path, { validate_only: true }, `validate:${slug}:${version}:${language.revision}:${contentHash}`);
    console.log(JSON.stringify({ slug, operation: "validated", ...validation }));
    if (validation.valid !== true) throw new Error(`${slug}: validation did not pass; not submitted`);
    if (flags.has("--submit")) {
      const submitted = await api(path, {}, `submit:${slug}:${version}`);
      if (submitted.valid !== true) throw new Error(`${slug}: Bird did not accept the review submission`);
      const latest = await api(`/whatsapp/templates/${slug}`);
      console.log(JSON.stringify({ slug, operation: "submitted", status: latest.status, languages: latest.languages, awaitingReview: !!latest.pending_version_id }));
    }
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Template operation failed");
  process.exitCode = 1;
});
