import { Router, type Request } from "express";
import { randomUUID } from "node:crypto";
import { db, blogPostsTable } from "@workspace/db";
import { and, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import sharp from "sharp";
import { objectStorageClient } from "../lib/objectStorage";
import { compile, draftSchema, importDocument, validatePublication } from "../lib/blog/content";
import { ensureBlogReady } from "../lib/blog/bootstrap";
import { importLinkedImages } from "../lib/blog/remoteImages";

export const adminBlogRouter = Router();
export const publicBlogRouter = Router();
const admin=(req:Request)=>(req as Request & {adminUser?:{id:string;role:string}}).adminUser;
const describe = (row: typeof blogPostsTable.$inferSelect) => ({
  id: row.id, draft: row.draft, revision: row.revision,
  published: !!row.published, publishedRevision: row.publishedRevision, updatedAt: row.updatedAt.toISOString(),
});
const fileSchema = z.object({filename:z.string().min(1).max(200),base64:z.string().max(2_800_000)});
function decode(data: unknown) {
  const file=fileSchema.parse(data);
  if(!/^[A-Za-z0-9+/]*={0,2}$/.test(file.base64)) throw new Error("Invalid file encoding.");
  const buffer=Buffer.from(file.base64,"base64");
  if(!buffer.length || buffer.length>2*1024*1024) throw new Error("Upload a non-empty file up to 2 MB.");
  return {...file,buffer};
}
function mediaFile(id:string) {
  if(!/^[a-f0-9-]{36}\.webp$/.test(id)) throw new Error("Invalid image");
  const dir=process.env.PRIVATE_OBJECT_DIR;
  if(!dir) throw new Error("Image storage is not configured.");
  const [bucket,...parts]=dir.replace(/^\/+/,"").split("/");
  return objectStorageClient.bucket(bucket).file([...parts,"blog-media",process.env.NODE_ENV === "production" ? "production" : "development",id].join("/"));
}
async function saveBlogImage(buffer: Buffer) {
  const image=sharp(buffer,{limitInputPixels:25_000_000});
  const meta=await image.metadata();
  if(!["jpeg","png","webp"].includes(meta.format ?? "")) throw new Error("Use a JPG, PNG or WebP image.");
  const data=await image.resize({width:1600,withoutEnlargement:true}).webp({quality:85}).toBuffer();
  const id=`${randomUUID()}.webp`;
  await mediaFile(id).save(data,{resumable:false,metadata:{contentType:"image/webp",cacheControl:"public,max-age=31536000,immutable"}});
  return `/api/public/blog/images/${id}`;
}
adminBlogRouter.use("/admin/blog", (req,res,next) => {
  if(admin(req)?.role !== "platform_admin") {res.status(403).json({error:"Platform admin access required."});return;}
  next();
});
adminBlogRouter.use("/admin/blog",async(_req,_res,next)=>{await ensureBlogReady();next();});
// These handlers are mounted after the existing cookie guard, before tenant auth.
adminBlogRouter.get("/admin/blog",async(_req,res)=>{
  res.set("Cache-Control","no-store").json((await db.select().from(blogPostsTable)).map(describe));
});
adminBlogRouter.post("/admin/blog/import",async(req,res)=>{
  const file=decode(req.body);
  const draft=await importDocument(file.filename,file.buffer);
  res.json(await importLinkedImages(draft, file.filename.toLowerCase().endsWith(".docx") ? "" : file.buffer.toString("utf8"), saveBlogImage));
});
adminBlogRouter.post("/admin/blog/preview",async(req,res)=>{
  res.set("Cache-Control","no-store").json({html:compile(draftSchema.parse(req.body)).html});
});
adminBlogRouter.post("/admin/blog/images",async(req,res)=>{
  const file=decode(req.body);
  res.json({url:await saveBlogImage(file.buffer)});
});
adminBlogRouter.post("/admin/blog",async(req,res)=>{
  const draft=draftSchema.parse(req.body);
  const [row]=await db.insert(blogPostsTable).values({slug:draft.slug,draft,createdBy:admin(req)!.id,updatedBy:admin(req)!.id}).returning();
  res.status(201).json(describe(row));
});
adminBlogRouter.put("/admin/blog/:id",async(req,res)=>{
  const id=z.string().uuid().parse(req.params.id);
  const {draft,revision}=z.object({draft:draftSchema,revision:z.number().int().positive()}).parse(req.body);
  const [old]=await db.select().from(blogPostsTable).where(eq(blogPostsTable.id,id));
  if(!old){res.status(404).json({error:"Post not found"});return;}
  // Once published, preserve the URL even after unpublishing.
  if(old.publishedRevision !== null && old.slug !== draft.slug){res.status(400).json({error:"A previously published URL cannot be changed."});return;}
  const [row]=await db.update(blogPostsTable).set({draft,slug:draft.slug,revision:revision+1,updatedBy:admin(req)!.id,updatedAt:new Date()})
    .where(and(eq(blogPostsTable.id,id),eq(blogPostsTable.revision,revision))).returning();
  if(!row){res.status(409).json({error:"This post changed in another session. Reload before saving."});return;}
  res.json(describe(row));
});
for(const action of ["publish","unpublish"] as const) {
  adminBlogRouter.post(`/admin/blog/:id/${action}`,async(req,res)=>{
    const id=z.string().uuid().parse(req.params.id);
    const {revision}=z.object({revision:z.number().int().positive()}).parse(req.body);
    const [old]=await db.select().from(blogPostsTable).where(eq(blogPostsTable.id,id));
    if(!old){res.status(404).json({error:"Post not found"});return;}
    const draft=draftSchema.parse(old.draft);
    if(action === "publish") validatePublication(draft);
    const [row]=await db.update(blogPostsTable).set({
      published:action==="publish"?compile(draft):null,
      publishedRevision:action==="publish"?revision+1:old.publishedRevision,
      revision:revision+1, updatedBy:admin(req)!.id,updatedAt:new Date(),
    }).where(and(eq(blogPostsTable.id,id),eq(blogPostsTable.revision,revision))).returning();
    if(!row){res.status(409).json({error:"This post changed. Reload before publishing."});return;}
    res.json(describe(row));
  });
}
adminBlogRouter.delete("/admin/blog/:id",async(req,res)=>{
  const id=z.string().uuid().parse(req.params.id);
  // Lock and check in the same transaction so a concurrent publish cannot be deleted.
  const result=await db.transaction(async tx=>{
    const [old]=await tx.select().from(blogPostsTable).where(eq(blogPostsTable.id,id)).for("update");
    if(!old)return 404;
    if(old.published)return 409;
    await tx.delete(blogPostsTable).where(eq(blogPostsTable.id,id));
    return 204;
  });
  if(result===204)res.sendStatus(204);
  else res.status(result).json({error:result===409?"Unpublish this post before deleting it.":"Post not found"});
});
adminBlogRouter.use("/admin/blog",(err:any,_req:any,res:any,_next:any)=>{
  const code=err.code ?? err.cause?.code;
  if(code==="23505"){res.status(409).json({error:"This URL slug is already in use."});return;}
  if(code){console.error("[blog] database operation failed",code);res.status(503).json({error:"Blog database is unavailable. Check that its migration has been applied."});return;}
  res.status(400).json({error:err instanceof z.ZodError?err.issues.map(i=>`${i.path.join(".")}: ${i.message}`).join("; "):err.message || "Unable to process this post."});
});
publicBlogRouter.get("/public/blog",async(_req,res)=>{
  await ensureBlogReady();
  // No process-local cache: another autoscale instance's publish is immediately visible.
  const rows=await db.select({published:blogPostsTable.published}).from(blogPostsTable).where(isNotNull(blogPostsTable.published));
  res.set("Cache-Control","no-store").json(rows.map(r=>r.published));
});
publicBlogRouter.get("/public/blog/images/:id",async(req,res)=>{
  try{
    const file=mediaFile(String(req.params.id));
    const [exists]=await file.exists();
    if(!exists){res.sendStatus(404);return;}
    res.type("image/webp").set("Cache-Control","public,max-age=31536000,immutable");
    file.createReadStream().on("error",()=>res.destroy()).pipe(res);
  }catch{res.sendStatus(404);}
});
