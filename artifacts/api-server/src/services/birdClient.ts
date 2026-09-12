import { randomUUID } from "node:crypto";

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
  path: "/sms/messages" | "/whatsapp/messages",
  payload: Record<string, unknown>,
): Promise<{ id: string }> {
  const accessKey = requireConfig("BIRD_ACCESS_KEY");
  const response = await fetch(`${getBirdApiBaseUrl()}${path}`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${accessKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": randomUUID(),
    },
    body: JSON.stringify(payload),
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

export async function sendBirdSms(to: string, body: string): Promise<{ id: string }> {
  return sendBirdMessage("/sms/messages", {
    to,
    from: requireConfig("BIRD_SMS_SENDER"),
    text: body,
    category: "transactional",
  });
}

export async function sendBirdWhatsApp(to: string, body: string): Promise<{ id: string }> {
  return sendBirdMessage("/whatsapp/messages", {
    to,
    from: requireConfig("BIRD_WHATSAPP_SENDER"),
    text: { text: body },
  });
}