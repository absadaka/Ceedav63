/** Crash-recovery test child. Never contacts an email provider. */
import { createHash } from "node:crypto";
import { pool } from "@workspace/db";
import { drainVerificationEmails } from "./verificationEmails.js";

if (process.env.NODE_ENV !== "test" || !process.send || process.env.REPLIT_DEPLOYMENT === "1") {
  throw new Error("Verification fixture is test-only");
}
const [userId, mode] = process.argv.slice(2);
if (!userId || !["crash", "recover"].includes(mode)) throw new Error("Invalid test fixture arguments");
await drainVerificationEmails(userId, async input => {
  const message = {
    key: input.idempotencyKey,
    payloadHash: createHash("sha256").update(JSON.stringify(input)).digest("hex"),
  };
  // In crash mode emulate provider acceptance, then lose the process before ACK.
  await new Promise<void>(resolve => process.send!(message, () => resolve()));
  if (mode === "crash") process.kill(process.pid, "SIGKILL");
  return { success: true, id: "fixture-accepted" };
});
await pool.end();
process.disconnect?.();
