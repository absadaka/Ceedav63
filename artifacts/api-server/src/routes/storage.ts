import { Router, type IRouter, type Request, type Response } from "express";
import { Readable } from "stream";
import { z } from "zod";
import { ObjectStorageService, ObjectNotFoundError } from "../lib/objectStorage";
import type { AuthRequest } from "../middleware/requireTenant";
import { MAX_UPLOAD_BYTES, reserveUpload, UploadLimitError } from "../lib/uploadBudget.js";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

const RequestUploadUrlBody = z.object({
  name: z.string().max(255).optional(),
  size: z.number().int().min(1).max(MAX_UPLOAD_BYTES),
  contentType: z.string().min(1).max(127).regex(/^[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+$/).transform(value => value.toLowerCase()),
});

router.post("/storage/uploads/request-url", async (req: Request, res: Response) => {
  const user = (req as AuthRequest).user;
  if (!user?.id || !user.tenantId) return res.status(401).json({ error: "Not authenticated." });
  const parsed = RequestUploadUrlBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid request body" });
  }

  try {
    const { token, objectPath } = await reserveUpload(user.tenantId, user.id, parsed.data.size, parsed.data.contentType);
    const uploadURL = `/api/storage/uploads/content?token=${token}`;
    res.setHeader("Cache-Control", "no-store");
    return res.json({
      uploadURL,
      objectPath,
      metadata: parsed.data,
    });
  } catch (error) {
    if (error instanceof UploadLimitError) {
      res.setHeader("Retry-After", "60");
      return res.status(429).json({ error: error.message });
    }
    return res.status(503).json({ error: "Failed to prepare upload. Please try again later." });
  }
});

router.get("/storage/public-objects/*filePath", async (req: Request, res: Response) => {
  try {
    const raw = (req.params as Record<string, unknown>).filePath;
    const filePath = Array.isArray(raw) ? raw.join("/") : String(raw ?? "");
    const file = await objectStorageService.searchPublicObject(filePath);
    if (!file) return res.status(404).json({ error: "File not found" });

    const response = await objectStorageService.downloadObject(file);
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    console.error("storage/public-objects", error);
    res.status(500).json({ error: "Failed to serve public object" });
  }
});

router.get("/storage/objects/*path", async (req: Request, res: Response) => {
  try {
    const raw = (req.params as Record<string, unknown>).path;
    const wildcardPath = Array.isArray(raw) ? raw.join("/") : String(raw ?? "");
    const objectPath = `/objects/${wildcardPath}`;
    const objectFile = await objectStorageService.getObjectEntityFile(objectPath);

    const tenantId = (req as AuthRequest).user?.tenantId;
    const canAccess = await objectStorageService.canAccessObjectEntity({
      userId: tenantId,
      objectFile,
    });
    if (!canAccess) {
      return res.status(403).json({ error: "Access denied" });
    }

    const response = await objectStorageService.downloadObject(objectFile);
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      return res.status(404).json({ error: "Object not found" });
    }
    console.error("storage/objects", error);
    res.status(500).json({ error: "Failed to serve object" });
  }
});

export default router;
