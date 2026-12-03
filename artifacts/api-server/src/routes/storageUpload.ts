import { Router } from "express";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { consumeUpload } from "../lib/uploadBudget.js";

export const storageUploadRouter = Router();
const storage = new ObjectStorageService();
let activeUploads = 0;

// Mounted BEFORE body parsers and tenant middleware. The short-lived, random
// capability is issued only after tenant authentication and quota reservation.
storageUploadRouter.put("/storage/uploads/content", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (activeUploads >= 4) {
    res.setHeader("Retry-After", "5");
    res.status(503).json({ error: "Uploads are busy. Please retry." });
    return;
  }
  activeUploads++;
  try {
    const token = typeof req.query.token === "string" ? req.query.token : "";
    const permit = await consumeUpload(token);
    if (!permit) {
      res.status(403).json({ error: "Invalid, expired or already used upload link." });
      return;
    }
    if (req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== permit.content_type ||
        (req.headers["content-length"] !== undefined && Number(req.headers["content-length"]) !== permit.size)) {
      res.status(400).json({ error: "Upload size or content type does not match." });
      return;
    }
    // Absolute deadline, not just an inactivity timeout. Never write partial or
    // oversized bytes to storage, and never trust only Content-Length.
    const deadline = setTimeout(() => req.destroy(), 30_000);
    deadline.unref();
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > permit.size) {
          res.once("finish", () => req.destroy());
          res.status(413).json({ error: "Upload exceeds the reserved size." });
          return;
        }
        chunks.push(Buffer.from(chunk));
      }
    } finally { clearTimeout(deadline); }
    if (size !== permit.size) {
      res.status(400).json({ error: "Upload size does not match." });
      return;
    }
    await storage.saveReservedUpload(permit.object_path, Buffer.concat(chunks, size), permit.content_type);
    res.sendStatus(200);
  } catch {
    // Do not log the capability URL or storage credentials.
    if (!res.headersSent && !res.destroyed) res.status(503).json({ error: "Upload unavailable. Please request a new upload link." });
  } finally { activeUploads--; }
});
