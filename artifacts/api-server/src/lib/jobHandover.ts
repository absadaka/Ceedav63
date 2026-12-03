import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ACL_POLICY_METADATA_KEY } from "./objectAcl.js";
import { ObjectStorageService } from "./objectStorage.js";

/** Vehicle handover checklist the customer signs when a Job Card is delivered. */
export const handoverInput = z.object({
  conditionConfirmed: z.literal(true),
  keysReturned: z.literal(true),
  rating: z.number().int().min(1).max(5),
  feedback: z.string().trim().max(1000).optional().default(""),
  signature: z.string().regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/).max(700_000),
});
export type HandoverInput = z.infer<typeof handoverInput>;

export interface HandoverRecord {
  version: 1;
  conditionConfirmed?: true; keysReturned: true;
  rating: number; feedback: string;
  signature: string; // private object path
  recordedAt: string; recordedBy: string; recordedByName: string | null;
}

export class HandoverError extends Error {
  constructor(message: string, public code = "handover_required") { super(message); }
}

export function parseHandoverInput(raw: unknown, express = false): Omit<HandoverInput, "conditionConfirmed"> & {conditionConfirmed?: true} {
  const parsed = (express ? handoverInput.omit({ conditionConfirmed: true }) : handoverInput).safeParse(raw);
  if (!parsed.success) throw new HandoverError("Tick every handover check, choose a customer rating from 1 to 5 and collect the customer's signature.");
  const bytes = Buffer.from(parsed.data.signature.split(",")[1], "base64");
  // PNG magic number; small blank-ish drawings are still a few hundred bytes.
  if (bytes.length < 200 || bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new HandoverError("The customer's signature is missing. Ask the customer to sign again.");
  return parsed.data;
}

/** Stores the signature privately for this workshop and returns its object path. */
export async function saveHandoverSignature(storage: ObjectStorageService, dataUrl: string, tenantId: string) {
  const objectPath = `/objects/uploads/${randomUUID()}`;
  await storage.getObjectEntityReference(objectPath).save(Buffer.from(dataUrl.split(",")[1], "base64"), {
    contentType: "image/png", resumable: false,
    metadata: { metadata: { [ACL_POLICY_METADATA_KEY]: JSON.stringify({ owner: tenantId, visibility: "private" }) } },
  });
  return objectPath;
}

export function parseHandover(note: string | null | undefined): HandoverRecord | null {
  if (!note) return null;
  try {
    const value = JSON.parse(note);
    return value?.version === 1 && typeof value.signature === "string" ? value : null;
  } catch { return null; }
}
