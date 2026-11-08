export async function checkInBooking(url: string) {
  let details: Record<string, unknown> = { status: "checked_in" };
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(details) });
    const result = await response.json();
    if (response.ok) return result;
    if (result.code !== "mileage_override_required") throw new Error(result.error || "Check-in failed. Nothing was changed.");
    const mileage = window.prompt(`${result.error}\n\nEnter the correct arrival mileage in km. To keep a lower reading, enter it and provide an override reason in the next step.`);
    if (mileage === null) throw new Error("Check-in cancelled. No changes were saved.");
    // Retrying the corrected reading keeps all validation on the server.
    if (Number(mileage.replace(/,/g, "")) < Number(String(result.expected_vehicle_mileage).replace(/,/g, ""))) {
      const reason = window.prompt("This reading is still below the vehicle record. Enter the reason for overriding it. The vehicle's recorded mileage will not be lowered.");
      if (!reason?.trim()) throw new Error("An override reason is required. No changes were saved.");
      details = { status: "checked_in", mileage_in: mileage.trim(), mileage_override: true, mileage_override_reason: reason.trim(),
        expected_vehicle_mileage: result.expected_vehicle_mileage, expected_mileage_in: result.expected_mileage_in };
    } else details = { status: "checked_in", mileage_in: mileage.trim() };
  }
  throw new Error("Check-in could not be completed. Review the mileage and try again.");
}
