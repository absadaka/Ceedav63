import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { ObjectStorageService, ObjectNotFoundError, objectStorageClient } from "../lib/objectStorage.js";
import { deny } from "./completionReports.js";

const storage=new ObjectStorageService();
export const imageTypes=["image/jpeg","image/png","image/webp"];
export async function reserveEvidence(contentType:string) {
  if(!imageTypes.includes(contentType)) deny("Unsupported image format.",400);
  const uploadURL=await storage.getObjectEntityUploadURL();
  return {uploadURL,objectPath:storage.normalizeObjectEntityPath(uploadURL)};
}
export async function deleteUnconfirmedEvidence(objectPath:string) {
  // Only staging objects minted by reserveEvidence are eligible. Never turn a
  // malformed/legacy reservation into permission to delete final evidence.
  if(!/^\/objects\/uploads\/[0-9a-f-]{36}$/i.test(objectPath)) {
    throw new Error("Invalid report evidence staging path");
  }
  let timer:ReturnType<typeof setTimeout> | undefined;
  try {
    // The SDK's delete options do not expose a request timeout. Bound the row
    // lock duration ourselves; a late deletion is safe because expired staging
    // reservations cannot be confirmed, and the row remains retryable.
    await Promise.race([
      storage.getObjectEntityReference(objectPath).delete({ignoreNotFound:true}),
      new Promise<never>((_resolve,reject)=>{
        timer=setTimeout(()=>reject(new Error("Report evidence deletion timed out")),10_000);
        timer.unref();
      }),
    ]);
  } finally { if(timer) clearTimeout(timer); }
}
export async function confirmEvidence(asset:any) {
  // An interrupted signed upload leaves no object. Keep the reservation
  // unconfirmed so the same upload can be retried and confirmed later.
  const source=await storage.getObjectEntityFile(asset.object_path).catch((error:unknown)=>{
    if(error instanceof ObjectNotFoundError) deny("The photo upload did not finish. Please retry.",409);
    throw error;
  });
  const [meta]=await source.getMetadata();
  const max=10*1024*1024;
  if(Number(meta.size)>max||Number(meta.size)!==asset.size) deny("Uploaded file size does not match the requested upload.",400);
  if((meta.contentType??"").split(";")[0]!==asset.content_type) deny("Uploaded file type does not match.",400);
  let [bytes]=await source.download();
  let type=asset.content_type;
  if(type.startsWith("image/")) {
    // Decode, strip EXIF/location and re-encode; reject bombs and malformed images.
    bytes=await sharp(bytes,{limitInputPixels:40_000_000}).rotate().resize(2000,2000,{fit:"inside",withoutEnlargement:true}).jpeg({quality:85}).toBuffer();
    type="image/jpeg";
  } else deny("Only image evidence is supported.",400);
  // A confirmed object has no client PUT URL: approval cannot later be changed
  // by reusing an unexpired staging upload URL.
  const immutablePath=`/objects/report-evidence/${randomUUID()}`;
  // getObjectEntityFile checks existence; construct the new immutable destination.
  const privateDir=storage.getPrivateObjectDir();
  const withoutSlash=privateDir.replace(/^\/+/,"");
  const bucketName=withoutSlash.split("/")[0];
  const prefix=withoutSlash.split("/").slice(1).join("/");
  const file=objectStorageClient.bucket(bucketName).file(`${prefix}${immutablePath.replace("/objects","")}`);
  await file.save(bytes,{resumable:false,contentType:type,metadata:{cacheControl:"private, no-store"}});
  await source.delete().catch(()=>{});
  return {object_path:immutablePath,content_type:type,size:bytes.length};
}
export async function evidenceBytes(asset:any) {
  const file=await storage.getObjectEntityFile(asset.object_path);
  const [bytes]=await file.download();
  return bytes;
}
export async function reportImages(tx:any,tenantId:string,report:any) {
  if(report.context?.job_type === "express_job" || report.body.visibility?.photos === false) return {};
  const ids=report.body.photos.map((p:any)=>p.asset_id);
  const images:Record<string,Buffer>={};
  if(!ids.length)return images;
  const {rows}=await tx.query("SELECT * FROM job_report_assets WHERE tenant_id=$1 AND report_id=$2 AND confirmed=true AND id=ANY($3::uuid[])",[tenantId,report.id,ids]);
  for(const asset of rows) images[asset.id]=await evidenceBytes(asset);
  if(ids.some((id:string)=>!images[id])) deny("Report evidence is unavailable. Please retry before generating the PDF.",409);
  return images;
}
