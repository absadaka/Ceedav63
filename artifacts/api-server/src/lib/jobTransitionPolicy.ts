export const STAGE_RANK: Record<string, number> = {
  new: 0, waiting: 1, on_hold: 2, qc: 3, in_progress: 4,
  waiting_parts: 4, completed: 5, invoiced: 6, paid: 7, delivered: 8,
};

export class JobTransitionBlocked extends Error {
  constructor(message: string, public code: string, public status = 409) { super(message); }
}

export function isBackwardMove(from: string, to: string, type?: string | null) {
  const ranks = type === "inspection"
    ? { ...STAGE_RANK, in_progress: 1, completed: 2, invoiced: 3, paid: 4, delivered: 5 }
    : STAGE_RANK;
  return to in ranks && from in ranks && ranks[to] < ranks[from];
}

export function requireStageTransition(input: {
  from: string; to: string; type?: string | null; role: string;
  invoiced: boolean; confirmed?: boolean; reason?: string; expectedStatus?: string;
}) {
  if (input.from === "delivered") throw new JobTransitionBlocked(
    "Delivered jobs stay closed. Use Reopen as comeback to create a linked job without changing the original invoice or payment.",
    "comeback_required");
  if (input.from === "cancelled") throw new JobTransitionBlocked("Cancelled jobs cannot change stage.", "job_closed");
  if (input.expectedStatus && input.from !== input.expectedStatus) throw new JobTransitionBlocked(
    "This job has changed since you opened it. Refresh and review the current stage.", "stage_changed");
  if (input.from === input.to) throw new JobTransitionBlocked("The job is already at this stage.", "stage_unchanged");
  if (input.type === "express_job") {
    // Older Express records retain their stored status; treat it as its
    // equivalent stage rather than rewriting customer history.
    const stages = ["waiting", "completed", "delivered"];
    const from = input.from === "on_hold" ? "waiting"
      : ["invoiced", "paid"].includes(input.from) ? "completed" : input.from;
    if (input.to !== "cancelled" && !stages.includes(input.to)) throw new JobTransitionBlocked(
      "Express uses Checked-in, Work Done and Delivered only.", "express_job_stage");
    if (input.to !== "cancelled" && !isBackwardMove(input.from,input.to,input.type) &&
        stages.indexOf(input.to) !== stages.indexOf(from) + 1) throw new JobTransitionBlocked(
      "Complete the current Express Job stage before moving to the next.", "express_job_stage_order");
  }
  if (!isBackwardMove(input.from, input.to, input.type)) return;
  if ((input.invoiced || ["invoiced", "paid"].includes(input.from)) && !["owner", "admin"].includes(input.role)) {
    throw new JobTransitionBlocked("Only an Owner or Admin can move a job backward after invoicing.", "backward_role_required", 403);
  }
  if (!input.confirmed || !input.reason?.trim() || !input.expectedStatus) throw new JobTransitionBlocked(
    "Confirm the backward move and enter a reason. Your name and the reason will be recorded.", "backward_confirmation_required");
}

export function requireComeback(role: string, status: string) {
  if (!["owner", "admin"].includes(role)) throw new JobTransitionBlocked(
    "Only an Owner or Admin can reopen a delivered job as a comeback.", "comeback_role_required", 403);
  if (status !== "delivered") throw new JobTransitionBlocked(
    "Only a delivered job can be reopened as a comeback.", "comeback_not_delivered");
}

export function parseComebackLink(note: string) {
  try {
    const value = JSON.parse(note);
    if (!["parent", "child"].includes(value.direction) || typeof value.jobId !== "string" ||
        !/^[0-9a-f-]{36}$/i.test(value.jobId) || typeof value.ref !== "string" || typeof value.reason !== "string") return null;
    return { direction: value.direction as "parent" | "child", jobId: value.jobId as string, ref: value.ref as string, reason: value.reason as string };
  } catch { return null; }
}
