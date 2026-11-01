export function isBackwardStage(from: string, to: string, inspection = false) {
  const rank: Record<string, number> = inspection
    ? { new: 0, waiting: 1, in_progress: 1, completed: 2, invoiced: 3, paid: 4, delivered: 5 }
    : { new: 0, waiting: 1, on_hold: 2, qc: 3, in_progress: 4, waiting_parts: 4, completed: 5, invoiced: 6, paid: 7, delivered: 8 };
  return from in rank && to in rank && rank[to] < rank[from];
}
export const canManageBilledStages = (role?: string) => role === "owner" || role === "admin";
