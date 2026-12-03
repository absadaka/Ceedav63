import { Router } from "express";
import { Readable } from "node:stream";
import { and, eq, inArray } from "drizzle-orm";
import { db, jobsTable, jobNotesTable, jobStatusHistoryTable, clientsTable, vehiclesTable, usersTable, bookingsTable, bookingActivityTable } from "@workspace/db";
import type { AuthRequest } from "../middleware/requireTenant.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { InvalidCheckInAttachment, validateCheckInAttachments } from "../lib/checkInUploads.js";
import { CHECK_IN_TERMS, CHECK_IN_TERMS_VERSION, checkInInput, checkInPaths, parseCheckIn, uploadTicket, verifyUploadTicket } from "../lib/jobCheckIn.js";
import { applyJobMileage, MileageError } from "../lib/jobMileage.js";

const router = Router({ mergeParams: true });
const storage = new ObjectStorageService();
const scope = (req: AuthRequest) => ({ tenantId: req.user!.tenantId, jobId: String(req.params.id), userId: req.user!.id });
const jobWhere = (jobId: string, tenantId: string) => and(eq(jobsTable.id, jobId), eq(jobsTable.tenant_id, tenantId));

router.use((req: AuthRequest, res, next) => {
  if (!req.user) return res.status(401).json({ error: "Sign in to continue" });
  if (!/^[0-9a-f-]{36}$/i.test(String(req.params.id))) return res.status(400).json({ error: "Invalid job" });
  return next();
});

router.get("/", async (req: AuthRequest, res) => {
  try {
    const { tenantId, jobId } = scope(req);
    const [job] = await db.select({ id: jobsTable.id }).from(jobsTable).where(jobWhere(jobId, tenantId)).limit(1);
    if (!job) return res.status(404).json({ error: "Job not found" });
    const [advisors, records] = await Promise.all([
      db.select({ id: usersTable.id, name: usersTable.name }).from(usersTable).where(and(
        eq(usersTable.tenant_id, tenantId), eq(usersTable.is_active, true),
        inArray(usersTable.role, ["owner", "admin", "service_advisor"]),
      )).orderBy(usersTable.name),
      db.select({ note: jobNotesTable.note }).from(jobNotesTable).where(and(
        eq(jobNotesTable.job_id, jobId), eq(jobNotesTable.tenant_id, tenantId), eq(jobNotesTable.type, "check_in"),
      )).limit(1),
    ]);
    return res.json({ advisors, terms: { version: CHECK_IN_TERMS_VERSION, text: CHECK_IN_TERMS }, record: parseCheckIn(records[0]?.note) });
  } catch (error) {
    req.log.error({ err: error }, "Could not load check-in");
    return res.status(500).json({ error: "Could not load check-in details. Please retry." });
  }
});

router.post("/uploads", async (req: AuthRequest, res) => {
  try {
    const { tenantId, jobId } = scope(req);
    const [job] = await db.select({ status: jobsTable.status, type: jobsTable.type }).from(jobsTable).where(jobWhere(jobId, tenantId)).limit(1);
    if (!job) return res.status(404).json({ error: "Job not found" });
    if (job.status !== "new" && !(job.type === "express_job" && job.status === "waiting")) return res.status(409).json({ error: "This job has moved beyond initial check-in. Refresh to see its latest stage." });
    const [existingIntake] = await db.select({ id: jobNotesTable.id }).from(jobNotesTable).where(and(
      eq(jobNotesTable.job_id, jobId), eq(jobNotesTable.tenant_id, tenantId), eq(jobNotesTable.type, "check_in"),
    )).limit(1);
    if (existingIntake) return res.status(409).json({ error: "This vehicle already has a saved check-in. Refresh to view it." });
    const secret = process.env.SESSION_SECRET;
    if (!secret) throw new Error("Upload signing unavailable");
    const uploadURL = await storage.getObjectEntityUploadURL();
    const objectPath = storage.normalizeObjectEntityPath(uploadURL);
    return res.json({ uploadURL, objectPath, ticket: uploadTicket(tenantId, jobId, objectPath, secret) });
  } catch (error) {
    req.log.error({ err: error }, "Check-in upload unavailable");
    return res.status(503).json({ error: "Image storage is unavailable. Please retry; your check-in has not been saved." });
  }
});

router.get("/media", async (req: AuthRequest, res) => {
  try {
    const { tenantId, jobId } = scope(req);
    const [row] = await db.select({ note: jobNotesTable.note }).from(jobNotesTable).where(and(
      eq(jobNotesTable.job_id, jobId), eq(jobNotesTable.tenant_id, tenantId), eq(jobNotesTable.type, "check_in"),
    )).limit(1);
    const path = String(req.query.path ?? "");
    if (!checkInPaths(parseCheckIn(row?.note)).includes(path)) return res.status(404).json({ error: "Image not found" });
    const file = await storage.getObjectEntityFile(path);
    if (!await storage.canAccessObjectEntity({ userId: tenantId, objectFile: file })) return res.status(403).json({ error: "Access denied" });
    const response = await storage.downloadObject(file);
    res.status(response.status);
    res.setHeader("Content-Type", response.headers.get("content-type") || "application/octet-stream");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (response.body) return Readable.fromWeb(response.body as any).pipe(res);
    return res.end();
  } catch (error) {
    req.log.warn({ err: error }, "Could not load check-in image");
    return res.status(404).json({ error: "Image unavailable" });
  }
});

router.post("/", async (req: AuthRequest, res) => {
  const parsed = checkInInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Check the mileage, fuel/charge level, service requirements, confirmations and signature.", fields: parsed.error.flatten().fieldErrors });
  const { tenantId, jobId, userId } = scope(req);
  const input = parsed.data;
  try {
    // Validate before storage calls; the transaction rechecks under a row lock.
    const [current] = await db.select({ status: jobsTable.status, type: jobsTable.type }).from(jobsTable).where(jobWhere(jobId, tenantId)).limit(1);
    if (!current) return res.status(404).json({ error: "Job not found" });
    if (current.status !== "new" && !(current.type === "express_job" && current.status === "waiting")) return res.status(409).json({ error: "This job has already been checked in or moved. Refresh to see its latest stage." });
    if (input.advisorId) {
      const [advisor] = await db.select({ id: usersTable.id }).from(usersTable).where(and(
        eq(usersTable.id, input.advisorId), eq(usersTable.tenant_id, tenantId), eq(usersTable.is_active, true),
        inArray(usersTable.role, ["owner", "admin", "service_advisor"]),
      )).limit(1);
      if (!advisor) return res.status(400).json({ error: "Select an active service advisor from this workshop." });
    }
    const attachments = [
      ...input.photos, ...input.damage.flatMap(d => d.photo ? [d.photo] : []),
      ...(input.signature.mode === "drawn" ? [input.signature.image] : []),
    ];
    for (const item of attachments) {
      const secret = process.env.SESSION_SECRET;
      if (!secret || !verifyUploadTicket(item.ticket, tenantId, jobId, item.path, secret)) return res.status(400).json({ error: "An image upload has expired or belongs to a different job. Remove it and upload again." });
    }
    await validateCheckInAttachments(
      [...new Set(attachments.map(item => item.path))].map(path => storage.getObjectEntityReference(path)), tenantId,
    );
    const record = await db.transaction(async tx => {
      const [job] = await tx.select().from(jobsTable).where(jobWhere(jobId, tenantId)).for("update");
      if (!job) throw new Error("JOB_NOT_FOUND");
      if (job.status !== "new" && !(job.type === "express_job" && job.status === "waiting")) throw new Error("ALREADY_CHECKED_IN");
      const [existingIntake] = await tx.select({id:jobNotesTable.id}).from(jobNotesTable).where(and(
        eq(jobNotesTable.job_id,jobId),eq(jobNotesTable.tenant_id,tenantId),eq(jobNotesTable.type,"check_in"))).limit(1);
      if (existingIntake) throw new Error("ALREADY_CHECKED_IN");
      if (job.type === "inspection" || job.type === "quick_repair") throw new Error("NOT_SERVICE_JOB");
      await applyJobMileage(tx, job, tenantId, req.user!, { ...input, mileage_in: input.mileage });
      const [client] = job.client_id ? await tx.select({ name: clientsTable.name, phone: clientsTable.phone, email: clientsTable.email }).from(clientsTable).where(and(eq(clientsTable.id, job.client_id), eq(clientsTable.tenant_id, tenantId))) : [];
      const [vehicle] = job.vehicle_id ? await tx.select({ make: vehiclesTable.make, model: vehiclesTable.model, year: vehiclesTable.year, color: vehiclesTable.color, plate: vehiclesTable.plate, vin: vehiclesTable.vin, fuel_type: vehiclesTable.fuel_type }).from(vehiclesTable).where(and(eq(vehiclesTable.id, job.vehicle_id), eq(vehiclesTable.tenant_id, tenantId))) : [];
      const now = new Date();
      const saved = {
        ...input, version: 1, recordedAt: now.toISOString(), recordedBy: userId,
        bookingId: job.booking_id, customer: client ?? null, vehicle: vehicle ?? null,
        levelKind: vehicle?.fuel_type?.toLowerCase() === "electric" ? "battery" : "fuel",
        termsText: CHECK_IN_TERMS,
        signature: input.signature.mode === "typed" ? input.signature : { mode: "drawn", image: input.signature.image.path },
        photos: input.photos.map(p => p.path),
        damage: input.damage.map(d => ({ ...d, photo: d.photo?.path })),
      };
      // Dedicated immutable record in the existing notes store; no live schema migration.
      await tx.insert(jobNotesTable).values({ job_id: jobId, tenant_id: tenantId, type: "check_in", note: JSON.stringify(saved), media: [], created_by: userId });
      await tx.update(jobsTable).set({
        status: "waiting", mileage_in: String(input.mileage), customer_concern: input.concern,
        advisor_id: input.advisorId ?? null, updated_at: now, updated_by: userId,
      }).where(jobWhere(jobId, tenantId));
      await tx.insert(jobStatusHistoryTable).values({ job_id: jobId, tenant_id: tenantId, from_status: job.status, to_status: "waiting", note: "Vehicle checked in; arrival readings and customer authorization recorded.", changed_by: userId });
      if (["service_job", "express_job"].includes(job.type ?? "") && job.booking_id) {
        const [arrived] = await tx.update(bookingsTable).set({ status: "checked_in", updated_at: now })
          .where(and(eq(bookingsTable.id, job.booking_id), eq(bookingsTable.tenant_id, tenantId), eq(bookingsTable.status, "confirmed")))
          .returning({ id: bookingsTable.id });
        if (arrived) await tx.insert(bookingActivityTable).values({
          tenant_id: tenantId, booking_id: arrived.id, type: "status_changed",
          from_status: "confirmed", to_status: "checked_in", created_by: userId,
          note: "Vehicle Check-In completed on the linked Job Card",
        });
      }
      return saved;
    });
    return res.status(201).json({ record, status: "waiting" });
  } catch (error) {
    if (error instanceof InvalidCheckInAttachment) return res.status(400).json({ error: error.message });
    const message = error instanceof Error ? error.message : "";
    if (message === "JOB_NOT_FOUND") return res.status(404).json({ error: "Job not found" });
    if (message === "ALREADY_CHECKED_IN") return res.status(409).json({ error: "This job has already been checked in. Refresh to see its latest stage." });
    if (message === "NOT_SERVICE_JOB") return res.status(400).json({ error: "This check-in form is for Job Cards." });
    if (error instanceof MileageError) return res.status(error.status).json({ error: error.message, code: error.code });
    req.log.error({ err: error }, "Could not save check-in");
    return res.status(503).json({ error: "Check-in could not be saved. Your job has not moved; please retry." });
  }
});

export default router;
