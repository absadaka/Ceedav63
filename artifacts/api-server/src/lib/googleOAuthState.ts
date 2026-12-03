import { randomBytes, timingSafeEqual } from "node:crypto";
import type { CookieOptions, Request, Response } from "express";

export const GOOGLE_STATE_TTL_MS = 10 * 60 * 1000;

function cookieName(): string {
  return process.env.NODE_ENV === "production"
    ? "__Host-ceeda_google_oauth"
    : "ceeda_google_oauth";
}

function cookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    // Google's cross-site, top-level GET callback must include this cookie.
    sameSite: "lax",
    path: "/",
    // Deliberately no Domain: only the initiating host may set this cookie.
  };
}

export function issueGoogleOAuthState(
  res: Response,
  context: { tenant: string; mode: string },
): string {
  const payload = Buffer.from(JSON.stringify({
    ...context,
    expiresAt: Date.now() + GOOGLE_STATE_TTL_MS,
  })).toString("base64url");
  const state = `${payload}.${randomBytes(32).toString("hex")}`;
  res.cookie(cookieName(), state, { ...cookieOptions(), maxAge: GOOGLE_STATE_TTL_MS });
  res.setHeader("Cache-Control", "no-store");
  return state;
}

export function consumeGoogleOAuthState(
  req: Request,
  res: Response,
): { tenant: string; mode: string } | null {
  const expected: unknown = req.cookies?.[cookieName()];
  const state = req.query["state"];

  // Consume on success AND failure, including Google's cancellation response.
  // A second attempt in the same browser intentionally replaces the first.
  res.clearCookie(cookieName(), cookieOptions());
  res.setHeader("Cache-Control", "no-store");
  if (typeof state !== "string" || typeof expected !== "string"
    || state.length === 0 || state.length > 2048) return null;
  const receivedBytes = Buffer.from(state);
  const expectedBytes = Buffer.from(expected);
  if (receivedBytes.length !== expectedBytes.length
    || !timingSafeEqual(receivedBytes, expectedBytes)) return null;

  // Never use tenant/mode (even for error redirects) until browser binding passes.
  try {
    const parts = state.split(".");
    if (parts.length !== 2 || !/^[a-f0-9]{64}$/.test(parts[1])) return null;
    const payload = JSON.parse(Buffer.from(parts[0], "base64url").toString());
    const now = Date.now();
    if (typeof payload.tenant !== "string" || typeof payload.mode !== "string"
      || !Number.isSafeInteger(payload.expiresAt)
      || payload.expiresAt <= now || payload.expiresAt > now + GOOGLE_STATE_TTL_MS) return null;
    return { tenant: payload.tenant, mode: payload.mode };
  } catch {
    return null;
  }
}
