---
name: Vehicle check-in scope
description: User-defined check-in workflow and design approval boundary.
---

For New-stage Check In, use the user's supplied vehicle check-in reference for information and design. Fetch customer and vehicle details from the booking as read-only information; these cannot be edited at check-in. Only mileage and fuel tank level / battery charging percentage can be added in these sections. Technician assignment and bay number belong in the next step, not the arrival form.

Check In must open a pop-up, not a separate page. Prefill customer and vehicle details, arrival mileage, and section 3 service requirements from the booking. Mileage and service requirements remain editable. Vehicle condition, valuables confirmation, terms, and signature are entered at check-in. Use a polished multi-view car diagram.

**Why:** The user explicitly corrected the earlier empty-fields rule and requested that service requirements and mileage prefill from the booking.

**How to apply:** Use current booking values when opening check-in, falling back to the job's values if absent. Do not overwrite edits on background refresh or prefill customer consent.

After the customer signs and Complete Check-In succeeds, automatically show a second pop-up asking for bay number and assigned technician. Do not wait until the user tries to start inspection to ask for them.

**Why:** The user explicitly requested this separation and asked to see the design before implementation, then specified that assignment should open immediately after completing the signed check-in.

**How to apply:** Keep prototypes separate from the live workflow until the user approves integration. The user removed Assigned Service Advisor from the arrival pop-up; do not reintroduce that field. Do not treat demo prefill, customer confirmations, or signatures as real customer data or consent.

Preserve the completed check-in as an arrival-time snapshot, including the authorization wording the customer accepted. Later edits to the customer, vehicle, or workshop terms must not rewrite a signed arrival record.

**Why:** A signature authorizes the details presented at check-in, not whatever those details become later.

**How to apply:** Show the saved arrival record separately from the job's current editable details; changes to live records must not silently alter historical consent.

Treat the server's committed check-in as completion; unrelated page refreshes must not delay assignment or make a successful signed check-in appear to have failed.

**Why:** The user reported slow saving. Waiting for dashboard/list refreshes after the signed record is already saved adds unnecessary delay and can invite duplicate submissions if a refresh fails.

**How to apply:** Finish required uploads, privacy checks and the atomic record save before advancing. Refresh other screens separately, and retain ownership/version safeguards when optimizing storage calls.

The user wants the car diagram to resemble a sedan inspection reference with black line drawings of both sides, front, rear and top, rather than a shaded SUV/minivan illustration.

**Why:** The user supplied a separate sedan diagram reference and specifically requested this visual change.

**How to apply:** Keep the diagram recognizable and uncluttered, with damage colors reserved for the actual condition marks. Preserve the meaning of saved mark coordinates when revising the artwork.
