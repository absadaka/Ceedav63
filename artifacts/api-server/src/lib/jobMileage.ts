import { and, eq } from "drizzle-orm";
import { db, vehiclesTable, jobStatusHistoryTable } from "@workspace/db";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Job = { id: string; status: typeof jobStatusHistoryTable.$inferInsert.to_status; vehicle_id: string | null; mileage_in: string | null; mileage_out: string | null };
export type MileageInput = {
  mileage_in?: string | number; mileage_out?: string | number;
  mileage_override?: boolean; mileage_override_reason?: string;
  expected_mileage_in?: string | null; expected_mileage_out?: string | null;
  expected_vehicle_mileage?: string | null;
};
export class MileageError extends Error {
  constructor(message: string, public code = "invalid_mileage", public status = 400) { super(message); }
}
export function mileageNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const text = String(value).trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.0+)?$/.test(text)) throw new MileageError("Mileage must be a whole number from 0 to 99,999,999 km.");
  const number = Number(text.replace(/,/g, ""));
  if (!Number.isSafeInteger(number) || number < 0 || number > 99999999) throw new MileageError("Mileage must be a whole number from 0 to 99,999,999 km.");
  return number;
}
export function validateMileageChange(old: string | null, next: string | number, vehicle: string | null, input: MileageInput, field: "mileage_in" | "mileage_out", floor?: number | null) {
  if (input.mileage_override_reason !== undefined && (typeof input.mileage_override_reason !== "string" || input.mileage_override_reason.length > 2000)) {
    throw new MileageError("Mileage override reason must be text of up to 2,000 characters.");
  }
  const value = mileageNumber(next), previous = mileageNumber(old), master = mileageNumber(vehicle);
  if (value === null) throw new MileageError("Enter a mileage reading. Existing readings cannot be cleared.");
  const expected = field === "mileage_in" ? input.expected_mileage_in : input.expected_mileage_out;
  if (expected !== undefined && mileageNumber(expected) !== previous ||
      input.expected_vehicle_mileage !== undefined && mileageNumber(input.expected_vehicle_mileage) !== master) {
    throw new MileageError("Mileage has changed since you opened this form. Close it and reopen to review the latest readings.", "mileage_changed", 409);
  }
  if (value === previous) return { value, changed: false, lower: false };
  const minimum = Math.max(previous ?? 0, master ?? 0, floor ?? 0);
  const lower = value < minimum;
  if (lower) {
    if (input.mileage_override !== true || !input.mileage_override_reason?.trim()) {
      throw new MileageError(`The reading ${value.toLocaleString("en-US")} km is below the recorded ${minimum.toLocaleString("en-US")} km. Confirm a mileage override and give a reason. The vehicle record will not be lowered.`, "mileage_override_required", 409);
    }
    if (expected === undefined || input.expected_vehicle_mileage === undefined) {
      throw new MileageError("Reload and review the recorded mileage before overriding it.", "mileage_changed", 409);
    }
  }
  return { value, changed: true, lower };
}

// Call only inside the same transaction as the job update, with the job locked.
// Lock the vehicle too, so two different jobs cannot overwrite a newer reading.
export async function applyJobMileage(tx: Tx, job: Job, tenantId: string, actor: { id: string; name: string }, input: MileageInput) {
  const fields = (["mileage_in", "mileage_out"] as const).filter(field => input[field] !== undefined);
  if (!fields.length) return { patch: {}, mileageHistory: [] };
  const [vehicle] = job.vehicle_id ? await tx.select().from(vehiclesTable)
    .where(and(eq(vehiclesTable.id, job.vehicle_id), eq(vehiclesTable.tenant_id, tenantId))).for("update") : [];
  if (job.vehicle_id && !vehicle) throw new MileageError("The vehicle could not be verified. Mileage was not saved.", "vehicle_not_found", 409);
  const originalMaster = vehicle?.mileage ?? null;
  let highest = mileageNumber(originalMaster);
  const patch: { mileage_in?: string; mileage_out?: string } = {};
  const changes: Array<{ field: "mileage_in" | "mileage_out"; value: number; lower: boolean }> = [];
  for (const field of fields) {
    const result = validateMileageChange(job[field], input[field]!, originalMaster, input, field,
      field === "mileage_out" ? mileageNumber(patch.mileage_in ?? job.mileage_in) : null);
    patch[field] = String(result.value);
    highest = Math.max(highest ?? 0, result.value);
    if (result.changed) changes.push({ field, value: result.value, lower: result.lower });
  }
  if (vehicle && highest !== null && (mileageNumber(originalMaster) === null || highest > mileageNumber(originalMaster)!)) {
    await tx.update(vehiclesTable).set({ mileage: String(highest), updated_at: new Date() })
      .where(and(eq(vehiclesTable.id, vehicle.id), eq(vehiclesTable.tenant_id, tenantId)));
  }
  const mileageHistory = [];
  for (const change of changes) {
    const old = mileageNumber(job[change.field]);
    const format = (value: number | null) => value === null ? "Not recorded" : `${value.toLocaleString("en-US")} km`;
    const note = `${change.field === "mileage_in" ? "Arrival" : "Departure"} mileage: ${format(old)} → ${format(change.value)}.${change.lower ? ` Override reason: ${input.mileage_override_reason!.trim()}. Vehicle mileage was not lowered.` : ""}`;
    const [entry] = await tx.insert(jobStatusHistoryTable).values({
      tenant_id: tenantId, job_id: job.id, from_status: job.status, to_status: job.status,
      note, changed_by: actor.id,
    }).returning();
    mileageHistory.push({ ...entry, changed_by_name: actor.name });
  }
  return { patch, vehicleMileage: vehicle ? String(highest ?? originalMaster ?? "") || null : null, mileageHistory };
}
