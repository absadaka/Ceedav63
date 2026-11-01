---
name: Job mileage corrections
description: Lower job readings require explicit reasoned overrides; job writes never lower the vehicle record.
---

Block a changed mileage reading below the previous job reading or the vehicle's recorded mileage unless the editor explicitly confirms an override and supplies a reason. Reject blank, negative, fractional and invalid readings. Departure mileage also cannot fall below arrival without an override.

**Why:** The user changed 34,000 to 100 km, received “Details saved,” and discovered that both job and vehicle mileage were lowered, the page stayed stale until reload, and no named timeline entry existed.

**How to apply:** Validate and audit changes on the server for job edits, creation with mileage, and signed intake. Bind corrections to reviewed baseline readings so a stale override cannot replace another person's update. Never trust caller-supplied audit identity.

A job-originated update may increase vehicle mileage but must never decrease it, even when a lower job reading is explicitly overridden. The correction belongs to that job, not the vehicle's high-water record. An unchanged historical reading must not require another override just because the vehicle has since accumulated more mileage.

**Why:** A historical job reading and a vehicle's current reading are different facts; correcting the former must not erase the latter.

**How to apply:** Serialize mileage writes with the vehicle record and keep job changes, vehicle increases and named old → new audit entries atomic. Preserve the signed check-in snapshot. Display the saved job reading and its audit immediately, then refresh relevant job and vehicle views. Do not silently repair old customer records as part of this validation change.
