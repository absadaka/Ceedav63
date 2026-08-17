import rateLimit from "express-rate-limit";

/**
 * Rate limiters for public, unauthenticated endpoints.
 *
 * The API runs behind the Replit deployment proxy, so `trust proxy` is set in
 * app.ts and req.ip reflects the real client IP taken from X-Forwarded-For.
 * All limiters use standard draft-7 RateLimit headers and return a JSON body
 * consistent with the rest of the API.
 */

const jsonMessage = { error: "Too many requests. Please try again later." };

/** Login: brute-force protection. 10 attempts / 15 min per IP. */
export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: jsonMessage,
});

/**
 * Email-sending endpoints (forgot-password, resend-verification):
 * prevents inbox flooding and Resend quota exhaustion. 5 / hour per IP.
 */
export const emailSendLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: jsonMessage,
});

/**
 * Email enumeration surface (check-email): 20 / 15 min per IP —
 * generous enough for a signup form, too slow for bulk enumeration.
 */
export const emailCheckLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: jsonMessage,
});

/** Token-guessing surfaces (reset-password, verify-email): 15 / 15 min per IP. */
export const tokenAttemptLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: jsonMessage,
});

/** Tenant onboarding: 3 new tenants / hour per IP. */
export const onboardingLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 3,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: jsonMessage,
});
