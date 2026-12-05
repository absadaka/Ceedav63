import { Router } from "express";
import { and, desc, eq } from "drizzle-orm";
import { db, jobsTable, jobNotesTable, tenantsTable } from "@workspace/db";
import { tokenAttemptLimiter } from "../middleware/rateLimit.js";
import { deliveryFeedbackInput, verifyDeliveryFeedbackToken } from "../lib/deliveryFeedback.js";
import { parseHandover } from "../lib/jobHandover.js";
import { customerEmailId } from "../services/customerEmails.js";
import { escapeEmailText as esc } from "../services/customerEmailTemplates.js";
import { queueDeliveryFeedbackAlert } from "../services/deliveryFeedbackAlerts.js";

const router = Router();
function page(shop: string, content: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Your experience — ${esc(shop)}</title><meta name="robots" content="noindex,nofollow">
    <style>body{margin:0;background:#f4f4f5;color:#18181b;font:16px/1.6 system-ui,sans-serif}
    main{box-sizing:border-box;max-width:520px;margin:40px auto;padding:28px;background:white;border:1px solid #e4e4e7;border-radius:12px}
    h1{font-size:24px;line-height:1.3}fieldset{border:0;padding:0;margin:20px 0}legend{font-weight:600}
    .ratings{display:flex;gap:12px;flex-wrap:wrap;margin:16px 0 4px}.ratings label{display:flex;gap:4px;align-items:center;padding:8px;border:1px solid #e4e4e7;border-radius:8px;cursor:pointer}
    textarea{box-sizing:border-box;width:100%;padding:12px;border:1px solid #d4d4d8;border-radius:8px;font:inherit}
    button{background:#6366f1;color:white;border:0;border-radius:8px;padding:12px 20px;font:inherit;cursor:pointer}
    p.hint{font-size:13px;color:#71717a}@media(max-width:540px){main{margin:16px;padding:20px}}</style></head>
    <body><main><p>${esc(shop)}</p>${content}</main></body></html>`;
}

router.all("/delivery-feedback", tokenAttemptLimiter, async (req, res) => {
  res.set({
    "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  });
  if (!["GET", "POST", "HEAD"].includes(req.method)) { res.sendStatus(405); return; }
  const token = req.method === "POST" ? req.body?.token : req.query.token;
  const identity = verifyDeliveryFeedbackToken(token);
  if (!identity) {
    res.status(400).type("html").send(page("Workshop feedback", "<h1>Link unavailable</h1><p>This feedback link is invalid or has expired. Please contact the workshop.</p>")); return;
  }
  try {
    const result = await db.transaction(async tx => {
      // Serialize submissions and re-check the signed delivery, never trust URL/body tenant IDs.
      const [job] = await tx.select({ id: jobsTable.id, status: jobsTable.status, shop: tenantsTable.name })
        .from(jobsTable).innerJoin(tenantsTable, eq(tenantsTable.id, jobsTable.tenant_id))
        .where(and(eq(jobsTable.id, identity.jobId), eq(jobsTable.tenant_id, identity.tenantId)))
        .for("update", { of: jobsTable }).limit(1);
      if (!job || job.status !== "delivered") return null;
      const [note] = await tx.select({ note: jobNotesTable.note }).from(jobNotesTable)
        .where(and(eq(jobNotesTable.job_id, job.id), eq(jobNotesTable.tenant_id, identity.tenantId), eq(jobNotesTable.type, "delivery_handover")))
        .orderBy(desc(jobNotesTable.created_at)).limit(1);
      if (parseHandover(note?.note)?.recordedAt !== identity.handoverAt) return null;
      const noteId = customerEmailId(`delivery-feedback:${identity.tenantId}:${job.id}`);
      const [existing] = await tx.select({ id: jobNotesTable.id }).from(jobNotesTable).where(eq(jobNotesTable.id, noteId)).limit(1);
      if (existing) return { shop: job.shop, saved: true };
      if (req.method !== "POST") return { shop: job.shop, saved: false };
      const input = deliveryFeedbackInput.safeParse(req.body);
      if (!input.success) return { shop: job.shop, saved: false, invalid: true };
      const submittedAt = new Date().toISOString();
      const inserted = await tx.insert(jobNotesTable).values({
        id: noteId, job_id: job.id, tenant_id: identity.tenantId, type: "delivery_feedback", media: [],
        note: JSON.stringify({ ...input.data, submittedAt, handoverAt: identity.handoverAt }),
      }).onConflictDoNothing().returning({ id: jobNotesTable.id });
      if (inserted.length) await queueDeliveryFeedbackAlert(tx, identity.tenantId, job.id, { rating: input.data.rating, submittedAt });
      return { shop: job.shop, saved: true };
    });
    if (!result) {
      res.status(404).type("html").send(page("Workshop feedback", "<h1>Feedback unavailable</h1><p>This signed delivery is no longer available.</p>")); return;
    }
    if (result.saved) {
      res.type("html").send(page(result.shop, "<h1>Thank you for your feedback</h1><p>Your overall experience rating has been shared privately with the workshop.</p>")); return;
    }
    res.status(result.invalid ? 400 : 200).type("html").send(page(result.shop, `
      <h1>How was your overall experience?</h1>
      <p>Thank you for choosing us. Your feedback helps us improve.</p>
      ${result.invalid ? '<p role="alert">Please choose a rating from 1 to 5 and keep comments within 1,000 characters.</p>' : ""}
      <form method="post" action="/api/delivery-feedback">
        <input type="hidden" name="token" value="${esc(String(token))}">
        <fieldset><legend>Overall experience</legend><div class="ratings">
          ${[1, 2, 3, 4, 5].map(n => `<label><input type="radio" name="rating" value="${n}" required>${n}</label>`).join("")}
        </div><p class="hint">1 = Poor · 2 = Fair · 3 = Good · 4 = Very good · 5 = Excellent</p></fieldset>
        <label for="feedback">Comments (optional)</label><textarea id="feedback" name="feedback" maxlength="1000" rows="4"></textarea>
        <p class="hint">Shared privately with the workshop. Please do not include sensitive information.</p>
        <button type="submit">Send feedback</button>
      </form>`));
  } catch {
    req.log.error("Could not save customer delivery feedback");
    res.status(503).type("html").send(page("Workshop feedback", "<h1>Please try again</h1><p>Your feedback could not be saved. Please retry shortly.</p>"));
  }
});
export default router;
