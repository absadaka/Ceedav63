import type { File } from "@google-cloud/storage";
import { ACL_POLICY_METADATA_KEY } from "./objectAcl.js";

export class InvalidCheckInAttachment extends Error {}

/** One metadata read supplies existence, type, size and ownership checks. */
export async function validateCheckInAttachment(file: Pick<File, "getMetadata" | "setMetadata">, tenantId: string) {
  const [metadata] = await file.getMetadata();
  const size = Number(metadata.size);
  if (!["image/png", "image/jpeg", "image/webp"].includes(metadata.contentType ?? "") ||
      !Number.isFinite(size) || size <= 0 || size > 10 * 1024 * 1024) {
    throw new InvalidCheckInAttachment("Use PNG, JPEG or WebP images up to 10 MB.");
  }
  const rawPolicy = metadata.metadata?.[ACL_POLICY_METADATA_KEY];
  const policy = rawPolicy ? JSON.parse(String(rawPolicy)) : null;
  if (policy && policy.owner !== tenantId) {
    throw new InvalidCheckInAttachment("An image belongs to a different account. Remove it and upload again.");
  }
  const privatePolicy = JSON.stringify({ owner: tenantId, visibility: "private" });
  if (rawPolicy === privatePolicy) return; // Safe retry: already validated and private.
  const generation = Number(metadata.generation);
  const metageneration = Number(metadata.metageneration);
  if (!Number.isSafeInteger(generation) || generation <= 0 ||
      !Number.isSafeInteger(metageneration) || metageneration <= 0) {
    throw new Error("Image version could not be verified.");
  }
  // Fail closed if content or ownership changed after our read.
  await file.setMetadata({ metadata: { [ACL_POLICY_METADATA_KEY]: privatePolicy } }, {
    ifGenerationMatch: generation, ifMetagenerationMatch: metageneration,
  });
}

export async function validateCheckInAttachments(files: Pick<File, "getMetadata" | "setMetadata">[], tenantId: string) {
  for (let offset = 0; offset < files.length; offset += 4) {
    const results = await Promise.allSettled(files.slice(offset, offset + 4).map(file => validateCheckInAttachment(file, tenantId)));
    const failed = results.find(result => result.status === "rejected");
    if (failed?.status === "rejected") throw failed.reason;
  }
}
