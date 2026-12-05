import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { SubmitDeliveryFeedbackBody } from "@workspace/api-zod";
import { authSiteUrl } from "./authLinks.js";

const payloadSchema = z.object({
  purpose: z.literal("delivery-feedback"),
  jobId: z.string().uuid(), tenantId: z.string().uuid(),
  handoverAt: z.string().datetime(), exp: z.number().int(),
});
export type DeliveryFeedbackToken = z.infer<typeof payloadSchema>;
export const deliveryFeedbackInput = SubmitDeliveryFeedbackBody.omit({ token: true }).extend({
  rating: z.coerce.number().int().min(1).max(5),
  feedback: z.string().trim().max(1000).optional().default(""),
});
export const deliveryFeedbackRecord = deliveryFeedbackInput.extend({
  submittedAt: z.string().datetime(), handoverAt: z.string().datetime(),
});

function signature(encoded: string) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is required for customer feedback");
  return createHmac("sha256", secret).update(`delivery-feedback:${encoded}`).digest("base64url");
}
export function createDeliveryFeedbackToken(jobId: string, tenantId: string, handoverAt: string) {
  const payload = payloadSchema.parse({
    purpose: "delivery-feedback", jobId, tenantId, handoverAt,
    exp: Date.now() + 30 * 24 * 60 * 60_000,
  });
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${encoded}.${signature(encoded)}`;
}
export function verifyDeliveryFeedbackToken(token: unknown): DeliveryFeedbackToken | null {
  if (typeof token !== "string" || token.length > 1600) return null;
  try {
    const [encoded, supplied, extra] = token.split(".");
    if (!encoded || !supplied || extra !== undefined) return null;
    const expected = signature(encoded);
    if (supplied.length !== expected.length || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) return null;
    const parsed = payloadSchema.safeParse(JSON.parse(Buffer.from(encoded, "base64url").toString()));
    return parsed.success && parsed.data.exp > Date.now() ? parsed.data : null;
  } catch { return null; }
}
export function deliveryFeedbackUrl(token: string) {
  return `${authSiteUrl()}/api/delivery-feedback?token=${encodeURIComponent(token)}`;
}
