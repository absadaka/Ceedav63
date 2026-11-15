import sharp from "sharp";
import { ObjectStorageService } from "../lib/objectStorage";

/** Read the workshop's saved branding from our storage, never arbitrary remote hosts. */
export async function reportShopLogo(value?: string | null, tenantId?: string): Promise<Buffer | null> {
  if (!value) return null;
  const storage = new ObjectStorageService();
  let bytes: Buffer;
  if (/^data:image\/(png|jpeg|webp);base64,/.test(value)) {
    bytes = Buffer.from(value.split(",")[1], "base64");
  } else {
    const objectPath = storage.normalizeObjectEntityPath(value).replace(/^\/api\/storage/, "");
    if (!objectPath.startsWith("/objects/") || !tenantId) throw new Error("Workshop logo must be uploaded in workshop settings before creating the PDF.");
    const file = await storage.getObjectEntityFile(objectPath);
    if (!await storage.canAccessObjectEntity({ userId: tenantId, objectFile: file })) throw new Error("Workshop logo is not accessible to this workshop.");
    const [meta] = await file.getMetadata();
    if (Number(meta.size) > 5 * 1024 * 1024) throw new Error("Workshop logo is too large.");
    [bytes] = await file.download();
  }
  if (bytes.length > 5 * 1024 * 1024) throw new Error("Workshop logo is too large.");
  return sharp(bytes, { limitInputPixels: 20_000_000 }).rotate().resize(700, 200, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
}
