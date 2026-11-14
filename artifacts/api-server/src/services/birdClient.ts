import { randomUUID } from "node:crypto";
import { outboundMessagingEnabled } from "./outboundMessagingPolicy.js";
import type { WhatsAppTemplate } from "./customerWhatsAppTemplates.js";

type BirdMessageResponse = {
  id?: string;
  status?: string;
};

function getBirdApiBaseUrl(): string {
  const key = process.env.BIRD_ACCESS_KEY || "";
  if (key.startsWith("bk_eu1_")) return "https://eu1.platform.bird.com/v1";
  if (key.startsWith("bk_us1_")) return "https://us1.platform.bird.com/v1";
  throw new Error("invalid_bird_access_key");
}

function requireConfig(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`missing_${name.toLowerCase()}`);
  return value;
}

async function sendBirdMessage(
  path: "/whatsapp/messages",
  payload: Record<string, unknown>,
  idempotencyKey: string = randomUUID(),
): Promise<{ id: string }> {
  if (!outboundMessagingEnabled()) {
    throw new Error("outgoing_messaging_disabled_in_testing");
  }
  const accessKey = requireConfig("BIRD_ACCESS_KEY");
  const response = await fetch(`${getBirdApiBaseUrl()}${path}`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${accessKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30_000),
  });

  const text = await response.text();
  let result: BirdMessageResponse & {
    code?: string;
    message?: string;
    error?: { code?: string; message?: string };
  } = {};

  if (text) {
    try {
      result = JSON.parse(text);
    } catch {
      if (!response.ok) throw new Error(`bird_http_${response.status}`);
    }
  }

  if (!response.ok) {
    const code = result.error?.code || result.code;
    const message = result.error?.message || result.message;
    throw new Error(
      [code, message].filter(Boolean).join(": ") || `bird_http_${response.status}`,
    );
  }

  if (!result.id) throw new Error("bird_response_missing_message_id");
  return { id: result.id };
}

export async function sendBirdWhatsApp(to: string, body: string, options?: { template?: WhatsAppTemplate; idempotencyKey?: string }): Promise<{ id: string }> {
  if (options?.template) {
    const response = await fetch(`${getBirdApiBaseUrl()}/whatsapp/templates/${options.template.slug}`, {
      headers: { Accept: "application/json", Authorization: `Bearer ${requireConfig("BIRD_ACCESS_KEY")}` },
      signal: AbortSignal.timeout(15_000),
    });
    const template = response.ok ? await response.json() as { status?: string; available_languages?: string[] } : null;
    if (response.status !== 404 && !response.ok) throw new Error(`bird_template_lookup_${response.status}`);
    if (template?.status === "active" && Array.isArray(template.available_languages) && template.available_languages.includes("en")) {
      return sendBirdMessage("/whatsapp/messages", {
        to, from: requireConfig("BIRD_WHATSAPP_SENDER"),
        template: { slug: options.template.slug, language: "en", components: [
          { type: "body", parameters: options.template.parameters.map((text, index) => ({
            type: "text", text,
            ...(options.template!.parameterNames?.[index] ? { name: options.template!.parameterNames[index] } : {}),
          })) },
        ] },
      }, options.idempotencyKey);
    }
    try {
      return await sendBirdMessage("/whatsapp/messages", {
        to, from: requireConfig("BIRD_WHATSAPP_SENDER"), text: { body, preview_url: false },
      }, options.idempotencyKey);
    } catch (error) {
      if (/E15044|WhatsAppServiceWindowClosed|service.window/i.test(String(error))) {
        throw new Error(`whatsapp_template_not_approved:${options.template.slug}`);
      }
      throw error;
    }
  }
  return sendBirdMessage("/whatsapp/messages", {
    to,
    from: requireConfig("BIRD_WHATSAPP_SENDER"),
    text: { body },
  }, options?.idempotencyKey);
}