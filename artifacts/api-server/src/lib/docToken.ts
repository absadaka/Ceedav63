import { createHmac, timingSafeEqual } from "crypto";

function getSecret(): string {
  // Never fall back to operational secrets (e.g. DATABASE_URL): anyone who
  // learns the fallback value could forge document/receipt tokens.
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error(
      "[docToken] SESSION_SECRET env var is required but not set. Set it before starting the server.",
    );
  }
  return secret;
}

const PDF_TTL_MS     = 15 * 60 * 1000;        // 15 minutes — for signed PDF links
const RECEIPT_TTL_MS = 72 * 60 * 60 * 1000;   // 72 hours  — for Stripe receipt pages

interface DocTokenPayload {
  t: "inv" | "quo" | "pmt" | "adv";
  id: string;
  tid: string;
  exp: number;
}

function sign(payload: DocTokenPayload): string {
  const secret = getSecret();
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

function verifyRaw(token: string): DocTokenPayload | null {
  try {
    const secret = getSecret();
    const dot = token.lastIndexOf(".");
    if (dot < 1) return null;
    const encoded = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const expected = createHmac("sha256", secret).update(encoded).digest("base64url");
    const eBuf = Buffer.from(expected);
    const sBuf = Buffer.from(sig);
    if (eBuf.length !== sBuf.length) return null;
    if (!timingSafeEqual(eBuf, sBuf)) return null;
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString()) as DocTokenPayload;
    if (!payload || typeof payload.exp !== "number") return null;
    if (payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function createDocToken(
  type: "invoice" | "quotation",
  id: string,
  tenantId: string,
): string {
  return sign({
    t: type === "invoice" ? "inv" : "quo",
    id,
    tid: tenantId,
    exp: Date.now() + PDF_TTL_MS,
  });
}

export function verifyDocToken(
  token: string | undefined,
  type: "invoice" | "quotation",
  id: string,
  tenantId: string,
): boolean {
  if (!token) return false;
  const payload = verifyRaw(token);
  if (!payload) return false;
  const expectedT = type === "invoice" ? "inv" : "quo";
  return payload.t === expectedT && payload.id === id && payload.tid === tenantId;
}

export function createPaymentReceiptToken(
  type: "invoice" | "quotation",
  id: string,
  tenantId: string,
): string {
  return sign({
    t: type === "invoice" ? "pmt" : "adv",
    id,
    tid: tenantId,
    exp: Date.now() + RECEIPT_TTL_MS,
  });
}

export function verifyPaymentReceiptToken(
  token: string | undefined,
  type: "invoice" | "quotation",
  id: string,
  tenantId: string,
): boolean {
  if (!token) return false;
  const payload = verifyRaw(token);
  if (!payload) return false;
  const expectedT = type === "invoice" ? "pmt" : "adv";
  return payload.t === expectedT && payload.id === id && payload.tid === tenantId;
}
