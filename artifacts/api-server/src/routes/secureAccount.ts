import { Router } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db, sessionsTable, usersTable } from "@workspace/db";
import { acceptWorkshopInvite } from "../services/workshopInvites.js";
import { tokenAttemptLimiter } from "../middleware/rateLimit.js";
import { AcceptWorkshopInvitationBody, AcceptWorkshopInvitationResponse, GetWorkshopAccountSecurityResponse } from "@workspace/api-zod";
import { recordAccountActivity } from "../lib/accountActivity.js";

const router = Router();
router.post("/auth/accept-invite", tokenAttemptLimiter, async (req, res) => {
  const input = AcceptWorkshopInvitationBody.parse(req.body);
  res.json(AcceptWorkshopInvitationResponse.parse(await acceptWorkshopInvite(input.token, input.newPassword, input.tenantSlug)));
});
router.get("/auth/account", async (req, res) => {
  const token = req.headers["x-session-token"];
  if (typeof token !== "string") { res.status(401).json({ error: "Sign in required." }); return; }
  const [user] = await db.select({ id: usersTable.id, email: usersTable.email, emailVerified: usersTable.email_verified,
    passwordChangeRequired: usersTable.password_change_required }).from(sessionsTable)
    .innerJoin(usersTable, eq(usersTable.id, sessionsTable.user_id)).where(and(
      eq(sessionsTable.token_hash, createHash("sha256").update(token).digest("hex")), gt(sessionsTable.expires_at, new Date()),
      eq(usersTable.is_active, true), isNull(usersTable.deleted_at)));
  if (!user || user.passwordChangeRequired) { res.status(401).json({ error: "Sign in required." }); return; }
  await recordAccountActivity(user.id, createHash("sha256").update(token).digest("hex"));
  res.json(GetWorkshopAccountSecurityResponse.parse({ user }));
});
router.use((error: any, req: any, res: any, _next: any) => {
  if (error instanceof z.ZodError) { res.status(400).json({ error: "Check your invitation and use a password of at least 8 characters." }); return; }
  req.log?.error({ err: error }, "Account action failed");
  res.status(error.status ?? 500).json({ error: error.status ? error.message : "Unable to complete this account action." });
});
export default router;
