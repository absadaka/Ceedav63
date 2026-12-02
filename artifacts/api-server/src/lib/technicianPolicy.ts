/** Role-specific projections deliberately allow fields rather than removing known secrets. */
export const TECHNICIAN_STATUSES = ["waiting", "on_hold", "qc", "in_progress", "waiting_parts"] as const;
export function technicianStage(status: string) {
  if (["completed","invoiced","paid","delivered","cancelled"].includes(status)) return "completed";
  return ["in_progress", "waiting_parts"].includes(status) ? "in_progress" : "on_hold";
}
export function technicianCanTransition(from: string, to: string, type?: string | null) {
  if (type === "express_job") return false; // Inspection and completion use their dedicated, audited endpoints.
  return (from === "waiting" || from === "on_hold" || from === "qc") && to === "in_progress"
    || (from === "in_progress" || from === "waiting_parts") && to === "on_hold"
    || from === "in_progress" && to === "completed"
    || type === "quick_repair" && ["new","waiting"].includes(from) && to === "in_progress";
}
export function selectFields(source: Record<string, any>, keys: string[]) {
  return Object.fromEntries(keys.filter(key => key in source).map(key => [key, source[key]]));
}
export const SAFE_JOB_FIELDS = "id ref type status priority bay started_at completed_at created_at scheduled_date customer_concern technician_note client_name make model year color plate_number mileage_in technician_id".split(" ");
