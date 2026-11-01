import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const CHECK_IN_TERMS_VERSION = "check-in-authorization-1";
export const CHECK_IN_TERMS = "I authorize the workshop to inspect my vehicle. Any additional work or parts must be approved by me before proceeding. I have removed personal belongings and valuables. The recorded vehicle condition and arrival readings have been reviewed with me. Charges, collection arrangements and any storage fees must be communicated separately before they apply.";
const attachment = z.object({
  path: z.string().regex(/^\/objects\/uploads\/[a-f0-9-]+$/),
  ticket: z.string().min(1).max(512),
}).strict();
export const checkInInput = z.object({
  mileage: z.number().int().min(0).max(99999999),
  mileage_override: z.boolean().optional(),
  mileage_override_reason: z.string().trim().max(2000).optional(),
  expected_mileage_in: z.string().nullable().optional(),
  expected_vehicle_mileage: z.string().nullable().optional(),
  levelPercent: z.number().int().min(0).max(100).nullable().optional(),
  checkedInAt: z.string().datetime({ offset: true }),
  concern: z.string().trim().min(1).max(500),
  services: z.array(z.string().trim().min(1).max(100)).max(20),
  notes: z.string().trim().max(3000),
  advisorId: z.string().uuid().nullable().optional(),
  valuablesAccepted: z.literal(true),
  termsAccepted: z.literal(true),
  termsVersion: z.literal(CHECK_IN_TERMS_VERSION),
  signature: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("typed"), name: z.string().trim().min(2).max(150) }).strict(),
    z.object({ mode: z.literal("drawn"), image: attachment }).strict(),
  ]),
  damage: z.array(z.object({
    x: z.number().min(0).max(100), y: z.number().min(0).max(100),
    type: z.enum(["Scratch", "Dent", "Paint damage", "Other"]),
    note: z.string().max(1000), photo: attachment.optional(),
  }).strict()).max(50),
  photos: z.array(attachment).max(20),
}).strict();
export type CheckInInput = z.infer<typeof checkInInput>;

function mac(value: string, secret: string) {
  return createHmac("sha256", secret).update(value).digest("hex");
}
export function uploadTicket(tenant: string, job: string, path: string, secret: string, now = Date.now()) {
  const expiry = now + 2 * 60 * 60 * 1000;
  return `${expiry}.${mac(`${tenant}:${job}:${path}:${expiry}`, secret)}`;
}
export function verifyUploadTicket(ticket: string, tenant: string, job: string, path: string, secret: string, now = Date.now()) {
  const [expiry, signature] = ticket.split(".");
  if (!signature || !/^[a-f0-9]{64}$/.test(signature) || !Number.isSafeInteger(Number(expiry)) || Number(expiry) < now) return false;
  const expected = mac(`${tenant}:${job}:${path}:${expiry}`, secret);
  return timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
}
export function checkInPaths(record: any): string[] {
  return [
    ...(Array.isArray(record?.photos) ? record.photos : []),
    ...(Array.isArray(record?.damage) ? record.damage.map((d: any) => d.photo).filter(Boolean) : []),
    ...(record?.signature?.mode === "drawn" ? [record.signature.image] : []),
  ].map((p: any) => typeof p === "string" ? p : p?.path).filter((p: unknown): p is string => typeof p === "string" && p.startsWith("/objects/uploads/"));
}
export function parseCheckIn(note?: string | null) {
  if (!note) return null;
  try {
    const value = JSON.parse(note);
    return value?.version === 1 && typeof value?.recordedAt === "string" ? value : null;
  } catch { return null; }
}
