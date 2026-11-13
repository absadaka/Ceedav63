/** Role-specific projections deliberately allow fields rather than removing known secrets. */
export const TECHNICIAN_STATUSES = ["on_hold", "qc", "in_progress", "waiting_parts"] as const;
export function technicianStage(status: string) {
  return ["in_progress", "waiting_parts"].includes(status) ? "in_progress" : "on_hold";
}
export function technicianCanTransition(from: string, to: string) {
  return (from === "on_hold" || from === "qc") && to === "in_progress"
    || (from === "in_progress" || from === "waiting_parts") && to === "on_hold";
}
export function selectFields(source: Record<string, any>, keys: string[]) {
  return Object.fromEntries(keys.filter(key => key in source).map(key => [key, source[key]]));
}
export const SAFE_JOB_FIELDS = "id ref type status priority bay started_at created_at scheduled_date customer_concern technician_note client_name make model year color plate_number mileage_in technician_id".split(" ");
export const SAFE_BOOKING_FIELDS = "id ref status scheduled_at duration_minutes client_name vehicle_make vehicle_model vehicle_year vehicle_color vehicle_plate notes".split(" ");
