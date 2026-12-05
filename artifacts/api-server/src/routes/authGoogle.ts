import { Router } from "express";
import { randomBytes, createHash } from "crypto";
import { db, usersTable, tenantsTable, sessionsTable } from "@workspace/db";
import { eq, and, isNull } from "drizzle-orm";
import { issueAdminSessionCookie } from "./admin.js";
import { invalidateUser } from "../lib/authCache.js";
import { consumeGoogleOAuthState, issueGoogleOAuthState } from "../lib/googleOAuthState.js";
import { authSiteUrl } from "../lib/authLinks.js";

const router = Router();

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

const PLATFORM_ROLES = ["platform_admin", "platform_support", "platform_finance", "platform_readonly"];

/* ─────────────────────────────────────────────────────────────────────────
   Helpers
───────────────────────────────────────────────────────────────────────── */

function getAppBaseUrl(): string {
  if (process.env.REPLIT_DEPLOYMENT === "1") return authSiteUrl();
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const prodDomain = process.env.REPLIT_DOMAINS?.split(",")[0];
  if (prodDomain) return `https://${prodDomain}`;
  if (process.env.REPLIT_DEV_DOMAIN) return `https://${process.env.REPLIT_DEV_DOMAIN}`;
  return "http://localhost:22965";
}

function getApiBaseUrl(): string {
  if (process.env.API_URL) return process.env.API_URL.replace(/\/$/, "");
  const prodDomain = process.env.REPLIT_DOMAINS?.split(",")[0];
  if (prodDomain) return `https://${prodDomain}`;
  if (process.env.REPLIT_DEV_DOMAIN) return `https://${process.env.REPLIT_DEV_DOMAIN}`;
  return "http://localhost:8080";
}

function buildGoogleAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const p = new URLSearchParams({
    client_id:     params.clientId,
    redirect_uri:  params.redirectUri,
    response_type: "code",
    scope:         "openid email profile",
    access_type:   "online",
    prompt:        "select_account",
    state:         params.state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p.toString()}`;
}

async function createSession(userId: string, req: any): Promise<string> {
  const rawToken = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.insert(sessionsTable).values({
    user_id: userId,
    token_hash: tokenHash,
    auth_method: "google",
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
   GET /api/auth/google
   Query: ?tenant=<slug>   (required for tenant login)
          ?mode=register    (optional, for new signups)
   Redirects to Google OAuth consent screen
───────────────────────────────────────────────────────────────────────── */
router.get("/auth/google", (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    return res.status(500).json({ error: "Google OAuth is not configured." });
  }

  const tenant = typeof req.query["tenant"] === "string" ? req.query["tenant"] : "";
  const mode = req.query["mode"] === "register" ? "register" : "login";
  const redirectUri = `${getApiBaseUrl()}/api/auth/google/callback`;
  const callbackOrigin = new URL(redirectUri);
  res.setHeader("Cache-Control", "no-store");
  // Host-only state cookies cannot follow users between custom domains.
  // Start on the registered callback host BEFORE issuing the binding cookie;
  // keep the registered Google redirect URI and CSRF protection unchanged.
  if (req.get("host")?.toLowerCase() !== callbackOrigin.host.toLowerCase()) {
    const startUrl = new URL("/api/auth/google", callbackOrigin.origin);
    startUrl.searchParams.set("mode", mode);
    if (tenant) startUrl.searchParams.set("tenant", tenant);
    return res.redirect(startUrl.toString());
  }
  const state = issueGoogleOAuthState(res, { tenant, mode });
  const url = buildGoogleAuthUrl({ clientId, redirectUri, state });

  console.log(`[google] starting OAuth, redirect_uri=${redirectUri}, tenant=${tenant || "(none)"}`);
  return res.redirect(url);
});

/* ─────────────────────────────────────────────────────────────────────────
   GET /api/auth/google/callback
   Google redirects here with ?code=...&state=...
───────────────────────────────────────────────────────────────────────── */
router.get("/auth/google/callback", async (req, res) => {
  const context = consumeGoogleOAuthState(req, res);
  if (!context) {
    const msg = encodeURIComponent("Google sign-in could not be verified. Please start sign-in again.");
    return res.redirect(`${getAppBaseUrl()}/auth?google_error=${msg}`);
  }
  const { tenant, mode } = context;

  const clientId     = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    return res.status(500).json({ error: "Google OAuth is not configured." });
  }

  const code = typeof req.query["code"] === "string" ? req.query["code"] : undefined;
  const error = req.query["error"];

  if (error !== undefined || !code) {
    const appBase = getAppBaseUrl();
    const loginPath = tenant ? `/${tenant}/login` : "/auth";
    const msg = encodeURIComponent("Google sign-in was cancelled or denied. Please try again.");
    return res.redirect(`${appBase}${loginPath}?google_error=${msg}`);
  }

  try {
    // 1. Exchange code for tokens
    const redirectUri = `${getApiBaseUrl()}/api/auth/google/callback`;
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id:     clientId,
        client_secret: clientSecret,
        redirect_uri:  redirectUri,
        grant_type:    "authorization_code",
      }),
    });
    const tokenData = await tokenRes.json() as {
      access_token?: string; id_token?: string; error?: string;
    };
    if (!tokenRes.ok || !tokenData.access_token) {
      console.error("[google/callback] token exchange failed:", tokenData);
      return res.redirect(`${getAppBaseUrl()}/auth?error=google_token`);
    }

    // 2. Fetch Google user info
    const userRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const googleUser = await userRes.json() as {
      id?: string; email?: string; name?: string; picture?: string;
    };
    if (!googleUser.id || !googleUser.email) {
      return res.redirect(`${getAppBaseUrl()}/auth?error=google_userinfo`);
    }

    const email = googleUser.email.toLowerCase().trim();

    // 3. Look up user by google_id first, then email
    let [user] = await db
      .select({
        id:          usersTable.id,
        email:       usersTable.email,
        name:        usersTable.name,
        role:        usersTable.role,
        is_active:   usersTable.is_active,
        password_change_required: usersTable.password_change_required,
        avatar_url:  usersTable.avatar_url,
        google_id:   usersTable.google_id,
        tenant_id:   usersTable.tenant_id,
      })
      .from(usersTable)
      .where(and(eq(usersTable.google_id, googleUser.id), isNull(usersTable.deleted_at)))
      .limit(1);

    if (!user) {
      // Try match by email
      [user] = await db
        .select({
          id:          usersTable.id,
          email:       usersTable.email,
          name:        usersTable.name,
          role:        usersTable.role,
          is_active:   usersTable.is_active,
          password_change_required: usersTable.password_change_required,
          avatar_url:  usersTable.avatar_url,
          google_id:   usersTable.google_id,
          tenant_id:   usersTable.tenant_id,
        })
        .from(usersTable)
        .where(and(eq(usersTable.email, email), isNull(usersTable.deleted_at)))
        .limit(1);

      if (user) {
        // Link google_id to existing account
        await db
          .update(usersTable)
          .set({ google_id: googleUser.id, email_verified: true })
          .where(eq(usersTable.id, user.id));
      }
    }

    if (!user) {
      // No account found. If this came from the signup flow (or there's no
      // tenant context), start onboarding prefilled with the Google profile.
      if (mode === "register" || !tenant) {
        console.log(`[google/callback] no account for ${email} — starting onboarding`);
        const prefill = Buffer.from(JSON.stringify({
          email,
          name: googleUser.name ?? "",
        })).toString("base64url");
        return res.redirect(`${getAppBaseUrl()}/register?google=${prefill}`);
      }
      console.warn(`[google/callback] no account found for ${email}`);
      return res.redirect(`${getAppBaseUrl()}/${tenant}/login?error=google_no_account`);
    }

    if (!user.is_active) {
      const loginPath = tenant ? `/${tenant}/login` : "/auth";
      return res.redirect(`${getAppBaseUrl()}${loginPath}?error=account_deactivated`);
    }
    if (user.password_change_required) {
      const loginPath = tenant ? `/${encodeURIComponent(tenant)}/login` : "/auth";
      return res.redirect(`${getAppBaseUrl()}${loginPath}?error=password_setup_required`);
    }

    // 4. Verify tenant membership if tenant slug provided
    let tenantRow: { id: string; slug: string; name: string; currency: string; timezone: string | null; logo_url: string | null } | null = null;
    if (tenant) {
      const [t] = await db
        .select({
          id:       tenantsTable.id,
          slug:     tenantsTable.slug,
          name:     tenantsTable.name,
          currency: tenantsTable.currency,
          timezone: tenantsTable.timezone,
          logo_url: tenantsTable.logo_url,
          status:   tenantsTable.status,
        })
        .from(tenantsTable)
        .where(and(eq(tenantsTable.slug, tenant), isNull(tenantsTable.deleted_at)))
        .limit(1);

      if (!t) {
        return res.redirect(`${getAppBaseUrl()}/${tenant}/login?error=tenant_not_found`);
      }
      if (t.status === "suspended") {
        return res.redirect(`${getAppBaseUrl()}/${tenant}/login?error=tenant_suspended`);
      }
      if (user.tenant_id !== t.id) {
        return res.redirect(`${getAppBaseUrl()}/${tenant}/login?error=not_a_member`);
      }
      tenantRow = t;
    } else if (user.tenant_id) {
      // No tenant in URL but user belongs to one — look it up
      const [t] = await db
        .select({
          id:       tenantsTable.id,
          slug:     tenantsTable.slug,
          name:     tenantsTable.name,
          currency: tenantsTable.currency,
          timezone: tenantsTable.timezone,
          logo_url: tenantsTable.logo_url,
          status:   tenantsTable.status,
        })
        .from(tenantsTable)
        .where(and(eq(tenantsTable.id, user.tenant_id), isNull(tenantsTable.deleted_at)))
        .limit(1);
      if (t) tenantRow = t;
    }

    // 5. Create a server-side session and build the callback payload
    const sessionToken = await createSession(user.id, req);

    // Platform staff sign into the admin console, which authenticates via an
    // HttpOnly cookie session — issue it here so they land signed-in.
    if (!user.tenant_id && PLATFORM_ROLES.includes(user.role)) {
      issueAdminSessionCookie(res, user.id);
    }

    const sessionPayload = {
      userId:        user.id,
      sessionToken,
      tenantSlug:    tenantRow?.slug ?? "",
      tenantId:      tenantRow?.id ?? user.tenant_id ?? "",
      name:          user.name,
      email:         user.email,
      role:          user.role,
      avatarUrl:     googleUser.picture ?? user.avatar_url ?? "",
      tenantName:    tenantRow?.name ?? "",
    };

    const encoded = Buffer.from(JSON.stringify(sessionPayload)).toString("base64url");
    const appBase = getAppBaseUrl();
    console.log(`[google/callback] login OK for ${email}, redirecting to ${appBase}/auth/google/callback`);
    return res.redirect(`${appBase}/auth/google/callback?session=${encoded}`);
  } catch (err) {
    console.error("[google/callback] error:", err);
    return res.redirect(`${getAppBaseUrl()}/auth?error=server_error`);
  }
});

export default router;
