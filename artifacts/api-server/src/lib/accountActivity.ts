import { and, eq, isNull, lt, or } from "drizzle-orm";
import { db, usersTable, sessionsTable } from "@workspace/db";

const recent = new Map<string, number>();
const INTERVAL = 60_000;
/** At most one activity write per minute/session, with a shared DB time guard. */
export async function recordAccountActivity(userId: string, tokenHash: string) {
  const key = `${userId}:${tokenHash}`, now = Date.now();
  if ((recent.get(key) ?? 0) > now - INTERVAL) return;
  recent.set(key, now);
  if (recent.size > 1000) recent.delete(recent.keys().next().value!);
  try {
    const cutoff = new Date(now - INTERVAL), at = new Date(now);
    await Promise.all([
      db.update(usersTable).set({ last_active_at: at }).where(and(eq(usersTable.id, userId),
        or(isNull(usersTable.last_active_at), lt(usersTable.last_active_at, cutoff)))),
      db.update(sessionsTable).set({ last_active_at: at }).where(and(eq(sessionsTable.token_hash, tokenHash),
        lt(sessionsTable.last_active_at, cutoff))),
    ]);
  } catch (error) { recent.delete(key); throw error; }
}
