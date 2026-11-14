import { randomBytes } from "node:crypto";

/** Live deployments must never use a shared testing credential. */
export function invitationPassword(env: Record<string, string | undefined> = process.env): string {
  if (env.REPLIT_DEPLOYMENT === "1") {
    return randomBytes(6).toString("base64url");
  }
  const password = env.DEVELOPMENT_TEST_ACCOUNT_PASSWORD;
  if (!password) {
    throw new Error("DEVELOPMENT_TEST_ACCOUNT_PASSWORD is required for testing invitations.");
  }
  return password;
}
