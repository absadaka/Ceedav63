import { Router } from "express";
import { createHash, randomBytes } from "crypto";
import { db, usersTable, tenantsTable, sessionsTable, passwordResetTokensTable, emailVerificationTokensTable, userInvitesTable } from "@workspace/db";
import { eq, and, isNull, gt } from "drizzle-orm";
import { sendEmail, passwordResetEmailHtml, emailVerificationEmailHtml } from "../services/email.js";
import { invalidateSession, clearSessionCache, invalidateUser } from "../lib/authCache.js";
import { hashPassword, verifyPassword } from "../lib/passwords.js";
import { authSiteUrl } from "../lib/authLinks.js";
import { canFinishPasswordSetup } from "../services/workshopInvites.js";
import secureAccountRouter from "./secureAccount.js";
import { recordAccountActivity } from "../lib/accountActivity.js";
import {
  loginLimiter,
  emailSendLimiter,
  emailCheckLimiter,
  tokenAttemptLimiter,
} from "../middleware/rateLimit.js";

const SITE_URL = authSiteUrl();

const router = Router();
router.use(secureAccountRouter);

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

async function createSession(userId: string, authMethod: string, req: any): Promise<string> {
  const rawToken = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.insert(sessionsTable).values({
    user_id: userId,
    token_hash: tokenHash,
    auth_method: authMethod,
    ip_address: req.ip ?? req.socket?.remoteAddress,
    user_agent: req.headers?.["user-agent"],
    expires_at: expiresAt,
    last_active_at: new Date(),
  });
  await db.update(usersTable).set({ last_login_at: new Date(), last_active_at: new Date() }).where(eq(usersTable.id, userId));
  invalidateUser(userId);
  return rawToken;
}

/* ─────────────────────────────────────────────────────────────────────────
   POST /api/auth/login
   Body: { email, password, tenantSlug? }
   Returns: { user, tenant, sessionToken }
───────────────────────────────────────────────────────────────────────── */
router.post("/auth/login", loginLimiter, async (req, res) => {
  try {
    const { email, password, tenantSlug } = req.body as {
      email?: string;
      password?: string;
      tenantSlug?: string;
    };

    if (!email || !password) {
      return res.status(400).json({ error: "Email and password are required." });
    }

    const row = await db
      .select({
        id:            usersTable.id,
        name:          usersTable.name,
        email:         usersTable.email,
        role:          usersTable.role,
        is_active:     usersTable.is_active,
        password_hash: usersTable.password_hash,
        password_change_required: usersTable.password_change_required,
        email_verified: usersTable.email_verified,
        avatar_url:    usersTable.avatar_url,
        tenant_id:     tenantsTable.id,
        tenant_slug:   tenantsTable.slug,
        tenant_name:   tenantsTable.name,
        tenant_currency: tenantsTable.currency,
        tenant_timezone: tenantsTable.timezone,
        tenant_logo:   tenantsTable.logo_url,
        tenant_status: tenantsTable.status,
      })
      .from(usersTable)
      .leftJoin(
        tenantsTable,
        and(eq(tenantsTable.id, usersTable.tenant_id), isNull(tenantsTable.deleted_at)),
      )
      .where(
        and(
          eq(usersTable.email, email.toLowerCase().trim()),
          isNull(usersTable.deleted_at),
        )
      )
      .limit(1)
      .then((rows) => rows[0] ?? null);

    if (!row || !row.password_hash) {
      return res.status(401).json({ error: "Incorrect email or password." });
    }

    if (!row.is_active) {
      return res.status(403).json({ error: "Your account has been deactivated. Contact your administrator." });
    }

    const valid = await verifyPassword(password, row.password_hash);
    if (!valid) {
      return res.status(401).json({ error: "Incorrect email or password." });
    }

    const tenant = row.tenant_id
      ? {
          id:       row.tenant_id,
          slug:     row.tenant_slug!,
          name:     row.tenant_name!,
          currency: row.tenant_currency!,
          timezone: row.tenant_timezone,
          logo_url: row.tenant_logo,
          status:   row.tenant_status!,
        }
      : null;

    if (tenantSlug && tenant && tenant.slug !== tenantSlug) {
      return res.status(403).json({ error: "This account does not belong to this workshop." });
    }

    if (tenant?.status === "suspended") {
      return res.status(403).json({ error: "This workshop account has been suspended." });
    }

    if (row.password_change_required) {
      if (!await canFinishPasswordSetup(db, { ...row, tenant_id: row.tenant_id })) {
        return res.status(403).json({ error: "Your invitation has been revoked. Contact the workshop owner." });
      }
      const setupToken = randomBytes(32).toString("hex");
      await db.insert(passwordResetTokensTable).values({ user_id: row.id,
        token_hash: createHash("sha256").update(setupToken).digest("hex"), expires_at: new Date(Date.now() + 10 * 60000) });
      return res.status(403).json({ error: "Set your own password before accessing your workshop.",
        code: "password_setup_required", passwordSetupToken: setupToken, tenantSlug: tenant?.slug });
    }
    const sessionToken = await createSession(row.id, "password", req);

    const user = row;

    return res.json({
      user: {
        id:        user.id,
        name:      user.name,
        email:     user.email,
        role:      user.role,
        avatarUrl: user.avatar_url,
        tenantId:  user.tenant_id,
        emailVerified: user.email_verified,
      },
      tenant: tenant
        ? {
            id:       tenant.id,
            slug:     tenant.slug,
            name:     tenant.name,
            currency: tenant.currency,
            timezone: tenant.timezone,
            logoUrl:  tenant.logo_url,
          }
        : null,
      sessionToken,
    });
  } catch (err) {
    console.error("[auth/login] error:", err);
    return res.status(500).json({ error: "Login failed. Please try again." });
  }
});

/* ─────────────────────────────────────────────────────────────────────────
   POST /api/auth/check-email
   Body: { email }
   Returns: { available: boolean }
───────────────────────────────────────────────────────────────────────── */
router.post("/auth/check-email", emailCheckLimiter, async (req, res) => {
  try {
    const { email } = req.body as { email?: string };
    if (!email) return res.status(400).json({ error: "Email is required." });

    const existing = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(and(eq(usersTable.email, email.toLowerCase().trim()), isNull(usersTable.deleted_at)))
      .limit(1)
      .then((r) => r[0] ?? null);

    return res.json({ available: !existing });
  } catch (err) {
    console.error("[auth/check-email] error:", err);
    return res.status(500).json({ error: "Internal server error." });
  }
});

/* ─────────────────────────────────────────────────────────────────────────
   GET /api/auth/me  — validate session token and return current user
───────────────────────────────────────────────────────────────────────── */
router.get("/auth/me", async (req, res) => {
  try {
    const rawToken = req.headers["x-session-token"] as string | undefined;
    if (!rawToken) return res.status(401).json({ error: "Not authenticated." });

    const tokenHash = createHash("sha256").update(rawToken).digest("hex");
    const now = new Date();

    const [session] = await db
      .select({ user_id: sessionsTable.user_id })
      .from(sessionsTable)
      .where(
        and(
          eq(sessionsTable.token_hash, tokenHash),
          gt(sessionsTable.expires_at, now)
        )
      )
      .limit(1);

    if (!session) return res.status(401).json({ error: "Session expired." });

    const user = await db
      .select({
        id:        usersTable.id,
        name:      usersTable.name,
        email:     usersTable.email,
        role:      usersTable.role,
        is_active: usersTable.is_active,
        tenant_id: usersTable.tenant_id,
        avatar_url: usersTable.avatar_url,
        email_verified: usersTable.email_verified,
        password_change_required: usersTable.password_change_required,
      })
      .from(usersTable)
      .where(and(eq(usersTable.id, session.user_id), isNull(usersTable.deleted_at)))
      .limit(1)
      .then((r) => r[0] ?? null);

    if (!user || !user.is_active) return res.status(401).json({ error: "Session expired." });
    if (user.password_change_required) return res.status(403).json({ error: "Set your own password before accessing your workshop.", code: "password_setup_required" });
    await recordAccountActivity(user.id, tokenHash);

    return res.json({ user });
  } catch (err) {
    console.error("[auth/me] error:", err);
    return res.status(500).json({ error: "Internal server error." });
  }
});

/* ─────────────────────────────────────────────────────────────────────────
   POST /api/auth/logout  — revoke the current session token
───────────────────────────────────────────────────────────────────────── */
router.post("/auth/logout", async (req, res) => {
  try {
    const rawToken = req.headers["x-session-token"] as string | undefined;
    if (rawToken) {
      const tokenHash = createHash("sha256").update(rawToken).digest("hex");
      await db
        .update(sessionsTable)
        .set({ expires_at: new Date() })
        .where(eq(sessionsTable.token_hash, tokenHash));
      invalidateSession(tokenHash);
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error("[auth/logout] error:", err);
    return res.json({ ok: true });
  }
});

/* ─────────────────────────────────────────────────────────────────────────
   GET /api/tenants/:slug/public  — unauthenticated tenant info for login page
───────────────────────────────────────────────────────────────────────── */
router.get("/tenants/:slug/public", async (req, res) => {
  try {
    const { slug } = req.params;
    const tenant = await db
      .select({
        id:       tenantsTable.id,
        slug:     tenantsTable.slug,
        name:     tenantsTable.name,
        currency: tenantsTable.currency,
        country:  tenantsTable.country,
        timezone: tenantsTable.timezone,
        logo_url: tenantsTable.logo_url,
        status:   tenantsTable.status,
      })
      .from(tenantsTable)
      .where(and(eq(tenantsTable.slug, slug), isNull(tenantsTable.deleted_at)))
      .limit(1)
      .then((r) => r[0] ?? null);

    if (!tenant) return res.status(404).json({ error: "Workshop not found." });

    return res.json({
      slug:               tenant.slug,
      name:               tenant.name,
      currency:           tenant.currency,
      country:            tenant.country,
      timezone:           tenant.timezone,
      logoUrl:            tenant.logo_url,
      allowedAuthMethods: ["password", "google", "magic_link"],
      ssoEnabled:         false,
    });
  } catch (err) {
    console.error("[tenants/public] error:", err);
    return res.status(500).json({ error: "Internal server error." });
  }
});

/* ─────────────────────────────────────────────────────────────────────────
   POST /api/auth/forgot-password
   Body: { email, tenantSlug? }
   Always returns 200 to avoid user enumeration.
───────────────────────────────────────────────────────────────────────── */
router.post("/auth/forgot-password", emailSendLimiter, async (req, res) => {
  try {
    const { email, tenantSlug } = req.body as { email?: string; tenantSlug?: string };

    if (!email) return res.status(400).json({ error: "Email is required." });

    const emailNorm = email.toLowerCase().trim();

    // Look up user (and their tenant so we can name the email)
    const row = await db
      .select({
        id:          usersTable.id,
        name:        usersTable.name,
        email:       usersTable.email,
        tenant_id:   usersTable.tenant_id,
        tenant_name: tenantsTable.name,
        tenant_slug: tenantsTable.slug,
      })
      .from(usersTable)
      .leftJoin(tenantsTable, and(eq(tenantsTable.id, usersTable.tenant_id), isNull(tenantsTable.deleted_at)))
      .where(and(eq(usersTable.email, emailNorm), isNull(usersTable.deleted_at)))
      .limit(1)
      .then((r) => r[0] ?? null);

    if (!row) {
      console.log(`[auth/forgot-password] no user found for email: ${emailNorm}`);
      return res.json({ ok: true });
    }

    // If tenantSlug provided, make sure it matches
    if (tenantSlug && row.tenant_slug && row.tenant_slug !== tenantSlug) {
      console.log(`[auth/forgot-password] tenant mismatch: user is in "${row.tenant_slug}", request was for "${tenantSlug}"`);
      return res.json({ ok: true });
    }

    const rawToken = randomBytes(32).toString("hex");
    const tokenHash = createHash("sha256").update(rawToken).digest("hex");
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes

    // Delete any existing unused tokens for this user to keep the table tidy
    await db
      .delete(passwordResetTokensTable)
      .where(and(eq(passwordResetTokensTable.user_id, row.id), isNull(passwordResetTokensTable.used_at)));

    await db.insert(passwordResetTokensTable).values({
      user_id:    row.id,
      token_hash: tokenHash,
      expires_at: expiresAt,
    });

    const slug = row.tenant_slug ?? tenantSlug ?? "";
    const resetUrl = slug
      ? `${SITE_URL}/${slug}/reset-password?token=${rawToken}`
      : `${SITE_URL}/auth/reset-password?token=${rawToken}`;
    const shopName = row.tenant_name ?? "ceeda";

    console.log(`[auth/forgot-password] sending reset email to ${row.email} (tenant: ${row.tenant_slug ?? "platform"})`);

    const emailResult = await sendEmail({
      to:       row.email,
      subject:  `Reset your ${shopName} password`,
      html:     passwordResetEmailHtml({ shopName, userName: row.name, resetUrl }),
      tenantId: row.tenant_id ?? "platform",
      shopName,
    });

    if (!emailResult.success) {
      console.error(`[auth/forgot-password] email send failed: ${emailResult.reason}`);
    } else {
      console.log(`[auth/forgot-password] email sent OK, id: ${emailResult.id}`);
    }

    return res.json({ ok: true });
  } catch (err) {
    console.error("[auth/forgot-password] error:", err);
    return res.json({ ok: true }); // Always succeed publicly
  }
});

/* ─────────────────────────────────────────────────────────────────────────
   POST /api/auth/reset-password
   Body: { token, newPassword }
───────────────────────────────────────────────────────────────────────── */
router.post("/auth/reset-password", tokenAttemptLimiter, async (req, res) => {
  try {
    const { token, newPassword } = req.body as { token?: string; newPassword?: string };

    if (typeof token !== "string" || typeof newPassword !== "string" || !token || !newPassword) {
      return res.status(400).json({ error: "Token and new password are required." });
    }
    if (newPassword.length < 8 || newPassword.length > 256) {
      return res.status(400).json({ error: "Password must be at least 8 characters." });
    }

    const tokenHash = createHash("sha256").update(token).digest("hex");
    const now = new Date();

    const [record] = await db
      .select({
        id:      passwordResetTokensTable.id,
        user_id: passwordResetTokensTable.user_id,
        used_at: passwordResetTokensTable.used_at,
        expires_at: passwordResetTokensTable.expires_at,
      })
      .from(passwordResetTokensTable)
      .where(eq(passwordResetTokensTable.token_hash, tokenHash))
      .limit(1);

    if (!record) {
      return res.status(400).json({ error: "This reset link is invalid or has expired." });
    }
    if (record.used_at) {
      return res.status(400).json({ error: "This reset link has already been used." });
    }
    if (record.expires_at < now) {
      return res.status(400).json({ error: "This reset link has expired. Please request a new one." });
    }

    const passwordHash = await hashPassword(newPassword);

    await db.transaction(async tx => {
      const [locked] = await tx.select().from(passwordResetTokensTable).where(eq(passwordResetTokensTable.id, record.id)).for("update");
      if (!locked || locked.used_at || locked.expires_at <= new Date()) throw Object.assign(new Error("This reset link is invalid, expired or already used."), { status: 400 });
      const [user] = await tx.select().from(usersTable).where(and(eq(usersTable.id, record.user_id), isNull(usersTable.deleted_at))).for("update");
      if (!user?.is_active || !await canFinishPasswordSetup(tx, user)) throw Object.assign(new Error("This account is not available."), { status: 403 });
      if (user.password_change_required && user.password_hash && await verifyPassword(newPassword, user.password_hash)) {
        throw Object.assign(new Error("Choose a new password, not your temporary password."), { status: 400 });
      }
      await tx.update(usersTable).set({ password_hash: passwordHash, password_change_required: false, updated_at: now }).where(eq(usersTable.id, user.id));
      await tx.update(passwordResetTokensTable).set({ used_at: now }).where(eq(passwordResetTokensTable.id, record.id));
      await tx.update(userInvitesTable).set({ status: "accepted", accepted_at: now, accepted_by: user.id }).where(and(
        eq(userInvitesTable.tenant_id, user.tenant_id!), eq(userInvitesTable.email, user.email), eq(userInvitesTable.status, "pending")));
      await tx.update(sessionsTable).set({ expires_at: now }).where(eq(sessionsTable.user_id, record.user_id));
    });
    invalidateUser(record.user_id);

    // Session cache is keyed by token hash and reset only knows the user id,
    // so drop the whole cache to make the revocation take effect immediately.
    clearSessionCache();

    return res.json({ ok: true });
  } catch (err) {
    req.log?.error({ err }, "Password reset failed");
    return res.status((err as any).status ?? 500).json({ error: (err as any).status ? (err as Error).message : "Password reset failed. Please try again." });
  }
});

/* ─────────────────────────────────────────────────────────────────────────
   POST /api/auth/verify-email
   Body: { token }
───────────────────────────────────────────────────────────────────────── */
router.post("/auth/verify-email", tokenAttemptLimiter, async (req, res) => {
  try {
    const { token } = req.body as { token?: string };

    if (!token) {
      return res.status(400).json({ error: "Token is required." });
    }

    const tokenHash = createHash("sha256").update(token).digest("hex");
    const now = new Date();

    const [record] = await db
      .select({
        id:         emailVerificationTokensTable.id,
        user_id:    emailVerificationTokensTable.user_id,
        used_at:    emailVerificationTokensTable.used_at,
        expires_at: emailVerificationTokensTable.expires_at,
      })
      .from(emailVerificationTokensTable)
      .where(eq(emailVerificationTokensTable.token_hash, tokenHash))
      .limit(1);

    if (!record) {
      return res.status(400).json({ error: "This verification link is invalid or has expired." });
    }
    if (record.used_at) {
      return res.status(400).json({ error: "This verification link has already been used." });
    }
    if (record.expires_at < now) {
      return res.status(400).json({ error: "This verification link has expired. Please request a new one." });
    }

    const consumed = await db.transaction(async tx => {
      const [claimed] = await tx.update(emailVerificationTokensTable).set({ used_at: now }).where(and(
        eq(emailVerificationTokensTable.id, record.id), isNull(emailVerificationTokensTable.used_at),
        gt(emailVerificationTokensTable.expires_at, new Date()),
      )).returning({ id: emailVerificationTokensTable.id });
      if (!claimed) return false;
      await tx.update(usersTable).set({ email_verified: true, updated_at: now })
        .where(and(eq(usersTable.id, record.user_id), isNull(usersTable.deleted_at)));
      return true;
    });
    if (!consumed) return res.status(400).json({ error: "This verification link is invalid, expired or already used." });

    invalidateUser(record.user_id);
    const [destination] = await db.select({ slug: tenantsTable.slug }).from(usersTable)
      .innerJoin(tenantsTable, eq(usersTable.tenant_id, tenantsTable.id)).where(eq(usersTable.id, record.user_id));
    return res.json({ ok: true, tenantSlug: destination?.slug ?? null });
  } catch (err) {
    console.error("[auth/verify-email] error:", err);
    return res.status(500).json({ error: "Email verification failed. Please try again." });
  }
});

/* ─────────────────────────────────────────────────────────────────────────
   POST /api/auth/resend-verification
   Body: { email, tenantSlug? }
   Always returns 200 to avoid user enumeration.
───────────────────────────────────────────────────────────────────────── */
router.post("/auth/resend-verification", emailSendLimiter, async (req, res) => {
  try {
    const { email, tenantSlug } = req.body as { email?: string; tenantSlug?: string };

    if (!email) return res.status(400).json({ error: "Email is required." });

    const emailNorm = email.toLowerCase().trim();

    const row = await db
      .select({
        id:             usersTable.id,
        name:           usersTable.name,
        email:          usersTable.email,
        email_verified: usersTable.email_verified,
        tenant_id:      usersTable.tenant_id,
        tenant_name:    tenantsTable.name,
        tenant_slug:    tenantsTable.slug,
      })
      .from(usersTable)
      .leftJoin(tenantsTable, and(eq(tenantsTable.id, usersTable.tenant_id), isNull(tenantsTable.deleted_at)))
      .where(and(eq(usersTable.email, emailNorm), isNull(usersTable.deleted_at)))
      .limit(1)
      .then((r) => r[0] ?? null);

    if (row && !row.email_verified && (!tenantSlug || row.tenant_slug === tenantSlug)) {
      const rawToken = randomBytes(32).toString("hex");
      const tokenHash = createHash("sha256").update(rawToken).digest("hex");
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

      // Delete any existing unused tokens for this user
      await db
        .delete(emailVerificationTokensTable)
        .where(and(eq(emailVerificationTokensTable.user_id, row.id), isNull(emailVerificationTokensTable.used_at)));

      await db.insert(emailVerificationTokensTable).values({
        user_id:    row.id,
        token_hash: tokenHash,
        expires_at: expiresAt,
      });

      const slug = row.tenant_slug ?? tenantSlug ?? "";
      const verifyUrl = `${SITE_URL}/${slug}/verify-email?token=${rawToken}`;
      const shopName = row.tenant_name ?? "ceeda";

      await sendEmail({
        to:       row.email,
        subject:  `Verify your email for ${shopName}`,
        html:     emailVerificationEmailHtml({ shopName, userName: row.name, verifyUrl }),
        tenantId: row.tenant_id ?? "platform",
        shopName,
      });
    }

    return res.json({ ok: true });
  } catch (err) {
    console.error("[auth/resend-verification] error:", err);
    return res.json({ ok: true });
  }
});

export async function sendEmailVerification(userId: string, userEmail: string, userName: string, tenantId: string | null, tenantName: string | null, tenantSlug: string | null): Promise<void> {
  const rawToken = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

  // Delete any existing unused tokens first
  await db
    .delete(emailVerificationTokensTable)
    .where(and(eq(emailVerificationTokensTable.user_id, userId), isNull(emailVerificationTokensTable.used_at)));

  await db.insert(emailVerificationTokensTable).values({
    user_id:    userId,
    token_hash: tokenHash,
    expires_at: expiresAt,
  });

  const slug = tenantSlug ?? "";
  const verifyUrl = `${SITE_URL}/${slug}/verify-email?token=${rawToken}`;
  const shopName = tenantName ?? "ceeda";

  await sendEmail({
    to:       userEmail,
    subject:  `Verify your email for ${shopName}`,
    html:     emailVerificationEmailHtml({ shopName, userName, verifyUrl }),
    tenantId: tenantId ?? "platform",
    shopName,
  });
}

export { createSession };
export default router;
